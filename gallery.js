(function () {
  "use strict";

  document.documentElement.classList.add("has-js");

  let config = window.FOTOCAP_CONFIG || {};
  let albumId = new URLSearchParams(window.location.search).get("album");
  let ALBUM_ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

  let DEMO_ALBUM = {
    version: 1,
    albumId: "demo",
    title: "Sesión de ejemplo",
    createdAt: "2026-12-11T19:18:00.000Z",
    updatedAt: "2026-12-11T19:18:00.000Z",
    photos: [
      {
        name: "Aurora.jpg",
        path: "demo/demo-01.jpg",
        width: 1400,
        height: 875,
        size: 90414,
      },
      {
        name: "Retrato al sol.jpg",
        path: "demo/demo-02.jpg",
        width: 900,
        height: 1350,
        size: 40917,
      },
      {
        name: "Sendero.jpg",
        path: "demo/demo-03.jpg",
        width: 1100,
        height: 1100,
        size: 181969,
      },
      {
        name: "Boda.jpg",
        path: "demo/demo-04.jpg",
        width: 1400,
        height: 900,
        size: 170595,
      },
      {
        name: "Valle.jpg",
        path: "demo/demo-05.jpg",
        width: 933,
        height: 1400,
        size: 205676,
      },
      {
        name: "Medusa.jpg",
        path: "demo/demo-06.jpg",
        width: 1200,
        height: 1200,
        size: 98913,
      },
      {
        name: "Bosque.jpg",
        path: "demo/demo-07.jpg",
        width: 1400,
        height: 875,
        size: 194318,
      },
      {
        name: "Noche.jpg",
        path: "demo/demo-08.jpg",
        width: 900,
        height: 1350,
        size: 146970,
      },
      {
        name: "Marea.jpg",
        path: "demo/demo-09.jpg",
        width: 1100,
        height: 1100,
        size: 181956,
      },
    ],
  };

  let elements = {
    demo: document.getElementById("demo"),
    loading: document.getElementById("loading"),
    album: document.getElementById("album"),
    albumKicker: document.getElementById("album-kicker"),
    albumTitle: document.getElementById("album-title"),
    albumMeta: document.getElementById("album-meta"),
    photoCount: document.getElementById("photo-count"),
    grid: document.getElementById("grid"),
    downloadAll: document.getElementById("download-all"),
    downloadStatus: document.getElementById("download-status"),
    lightbox: document.getElementById("lightbox"),
    lightboxImage: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    lightboxCounter: document.getElementById("lightbox-counter"),
    lightboxDownload: document.getElementById("lightbox-download"),
    lightboxClose: document.getElementById("lightbox-close"),
    lightboxPrev: document.getElementById("lightbox-prev"),
    lightboxNext: document.getElementById("lightbox-next"),
  };

  let state = {
    album: null,
    photos: [],
    supabaseUrl: normalizeBaseUrl(config.supabaseUrl),
    bucket: String(config.bucket || "photobooth").trim(),
    albumsFolder: String(config.albumsFolder || "albums")
      .replace(/^\/+|\/+$/g, ""),
    downloadingAll: false,
    activePhoto: null,
    activeIndex: -1,
    lastFocused: null,
    statusTimer: null,
    isDemo: false,
  };

  let cardObserver = null;
  let currentCards = [];
  let masonryTimer = null;
  let lastLayoutWidth = window.innerWidth;

  function normalizeBaseUrl(value) {
    return String(value || "").replace(/\/+$/, "");
  }

  function encodePath(path) {
    return String(path)
      .split("/")
      .map(encodeURIComponent)
      .join("/");
  }

  function publicUrl(relativePath) {
    return (
      state.supabaseUrl +
      "/storage/v1/object/public/" +
      encodeURIComponent(state.bucket) +
      "/" +
      encodePath(relativePath)
    );
  }

  function photoUrl(path) {
    let value = String(path || "");

    if (value.indexOf("demo/") === 0) {
      return value;
    }

    return publicUrl(value);
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatDate(value) {
    if (!value) return "";

    let date = new Date(value);

    if (Number.isNaN(date.getTime())) return "";

    try {
      return new Intl.DateTimeFormat("es", {
        dateStyle: "long",
        timeStyle: "short",
      }).format(date);
    } catch (error) {
      return date.toLocaleString();
    }
  }

  function formatBytes(bytes) {
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
      return "";
    }

    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function photoSpecs(photo) {
    let pieces = [];
    let size = formatBytes(photo.size);

    if (size) pieces.push(size);

    if (photo.width && photo.height) {
      pieces.push(photo.width + " × " + photo.height);
    }

    return pieces.join(" · ");
  }

  function downloadName(photo, index) {
    let match = String(photo.path || "").match(/\.([a-z0-9]+)$/i);
    let extension = match ? "." + match[1].toLowerCase() : ".jpg";

    return "Fotocap_" + pad(index + 1) + extension;
  }

  function showAlbum() {
    elements.loading.hidden = true;
    elements.album.hidden = false;
  }

  function showDemo() {
    state.isDemo = true;
    state.album = DEMO_ALBUM;
    state.photos = DEMO_ALBUM.photos;

    elements.demo.hidden = false;

    renderAlbum();
  }

  function setStatus(message, autoClearMs) {
    window.clearTimeout(state.statusTimer);

    elements.downloadStatus.textContent = message || "";
    elements.downloadStatus.hidden = !message;

    if (message && autoClearMs) {
      state.statusTimer = window.setTimeout(function () {
        setStatus("");
      }, autoClearMs);
    }
  }

  function setAlbumMeta(count) {
    let parts = [count + (count === 1 ? " foto" : " fotos")];
    let date = formatDate(state.album && state.album.createdAt);

    if (date) parts.push(date);

    elements.albumMeta.textContent = parts.join(" · ");
  }

  /* ----------------------------------------------------------------------- */
  /* COLOR DE ACENTO A PARTIR DE LA PORTADA                                   */
  /* ----------------------------------------------------------------------- */

  function rgbToHsl(r, g, b) {
    let max = Math.max(r, g, b);
    let min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    let l = (max + min) / 2;

    if (max !== min) {
      let d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

      switch (max) {
        case r:
          h = (g - b) / d + (g < b ? 6 : 0);
          break;
        case g:
          h = (b - r) / d + 2;
          break;
        default:
          h = (r - g) / d + 4;
      }

      h /= 6;
    }

    return [h, s, l];
  }

  function hslToRgb(h, s, l) {
    if (s === 0) return [l, l, l];

    let q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    let p = 2 * l - q;

    function hueToRgb(t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }

    return [hueToRgb(h + 1 / 3), hueToRgb(h), hueToRgb(h - 1 / 3)];
  }

  function applyAccentFromCover(photo) {
    if (!photo || !photo.path) return;

    let image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";

    image.onload = function () {
      try {
        let size = 28;
        let canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;

        let context = canvas.getContext("2d", {
          willReadFrequently: true,
        });

        if (!context) return;

        context.drawImage(image, 0, 0, size, size);

        let pixels = context.getImageData(0, 0, size, size).data;
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;
        let totalWeight = 0;

        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] < 180) continue;

          let r = pixels[i] / 255;
          let g = pixels[i + 1] / 255;
          let b = pixels[i + 2] / 255;
          let max = Math.max(r, g, b);
          let min = Math.min(r, g, b);
          let lightness = (max + min) / 2;
          let delta = max - min;
          let saturation =
            delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));

          if (saturation < 0.16 || lightness < 0.1 || lightness > 0.92) {
            continue;
          }

          let weight =
            saturation * (1 - Math.abs(lightness - 0.55) * 1.35);

          if (weight <= 0) continue;

          totalR += r * weight;
          totalG += g * weight;
          totalB += b * weight;
          totalWeight += weight;
        }

        if (totalWeight <= 0) return;

        let hsl = rgbToHsl(
          totalR / totalWeight,
          totalG / totalWeight,
          totalB / totalWeight,
        );

        let hue = hsl[0] * 360;
        let saturation = clamp(hsl[1], 0.5, 0.8) * 100;
        let lightness = clamp(hsl[2], 0.58, 0.72) * 100;
        let rgb = hslToRgb(hue / 360, saturation / 100, lightness / 100);
        let luminance =
          0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

        let root = document.documentElement;
        root.style.setProperty(
          "--accent",
          "hsl(" +
            hue.toFixed(1) +
            " " +
            saturation.toFixed(1) +
            "% " +
            lightness.toFixed(1) +
            "%)",
        );
        root.style.setProperty(
          "--accent-soft",
          "hsla(" +
            hue.toFixed(1) +
            ", " +
            saturation.toFixed(1) +
            "%, " +
            lightness.toFixed(1) +
            "%, 0.14)",
        );
        root.style.setProperty(
          "--accent-line",
          "hsla(" +
            hue.toFixed(1) +
            ", " +
            saturation.toFixed(1) +
            "%, " +
            lightness.toFixed(1) +
            "%, 0.42)",
        );
        root.style.setProperty(
          "--accent-ink",
          luminance > 0.55 ? "#16110b" : "#f5f1e7",
        );
      } catch (error) {
        console.warn("No se pudo extraer el color de la portada", error);
      }
    };

    image.src = photoUrl(photo.path);
  }

  /* ----------------------------------------------------------------------- */
  /* TARJETAS                                                                 */
  /* ----------------------------------------------------------------------- */

  function makePhotoCard(photo, index, total) {
    let ratio =
      photo.width && photo.height ? photo.width / photo.height : 1.5;
    let orientation =
      ratio >= 1.15
        ? "is-landscape"
        : ratio <= 0.85
          ? "is-portrait"
          : "is-square";

    let card = document.createElement("article");
    card.className = "card " + orientation;

    if (total === 1) {
      card.classList.add("is-single");
    }

    card.style.setProperty("--ratio", ratio.toFixed(4));
    card.style.setProperty("--delay", (index % 5) * 70 + "ms");

    let thumb = document.createElement("button");
    thumb.type = "button";
    thumb.className = "thumb";
    thumb.setAttribute("aria-label", "Ver foto " + (index + 1));

    let image = document.createElement("img");
    image.loading = index === 0 ? "eager" : "lazy";
    image.decoding = "async";
    image.alt = "Foto " + (index + 1);
    image.src = photoUrl(photo.path);

    image.addEventListener("error", function () {
      thumb.classList.add("broken");
      image.style.display = "none";
    });

    let frameIndex = document.createElement("span");
    frameIndex.className = "frame-index";
    frameIndex.textContent = pad(index + 1);
    frameIndex.setAttribute("aria-hidden", "true");

    thumb.appendChild(image);
    thumb.appendChild(frameIndex);
    thumb.addEventListener("click", function () {
      openLightbox(index);
    });

    let meta = document.createElement("div");
    meta.className = "card-meta";

    let specs = document.createElement("span");
    specs.className = "card-specs";
    specs.textContent =
      formatBytes(photo.size) ||
      (photo.width && photo.height ? photo.width + " × " + photo.height : "");

    let download = document.createElement("button");
    download.type = "button";
    download.className = "card-download";
    download.textContent = "Descargar";
    download.addEventListener("click", function (event) {
      event.stopPropagation();
      void downloadPhoto(photo);
    });

    meta.appendChild(specs);
    meta.appendChild(download);

    card.appendChild(thumb);
    card.appendChild(meta);

    return card;
  }

  function masonryColumnCount() {
    if (window.innerWidth >= 1100) return 4;
    if (window.innerWidth >= 700) return 3;

    return 2;
  }

  function layoutMasonry(cards) {
    elements.grid.replaceChildren();
    elements.grid.classList.remove("is-single-grid");
    elements.grid.classList.add("is-masonry");

    let columns = [];
    let count = masonryColumnCount();

    for (let index = 0; index < count; index++) {
      let column = document.createElement("div");
      column.className = "masonry-column";
      columns.push(column);
      elements.grid.appendChild(column);
    }

    cards.forEach(function (card) {
      let shortest = columns[0];

      for (let index = 1; index < columns.length; index++) {
        if (
          columns[index].getBoundingClientRect().height <
          shortest.getBoundingClientRect().height
        ) {
          shortest = columns[index];
        }
      }

      shortest.appendChild(card);
    });
  }

  function layoutAlbum(cards) {
    lastLayoutWidth = window.innerWidth;

    elements.grid.replaceChildren();
    elements.grid.classList.remove("is-masonry", "is-single-grid");

    if (!cards || cards.length === 0) return;

    if (cards.length === 1) {
      elements.grid.classList.add("is-single-grid");
      elements.grid.appendChild(cards[0]);
      return;
    }

    layoutMasonry(cards);
  }

  function observeCards(cards) {
    if (!("IntersectionObserver" in window)) {
      cards.forEach(function (card) {
        card.classList.add("is-visible");
      });
      return;
    }

    if (!cardObserver) {
      cardObserver = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-visible");
              cardObserver.unobserve(entry.target);
            }
          });
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
      );
    }

    cards.forEach(function (card) {
      cardObserver.observe(card);
    });
  }

  function setupCardTilt() {
    if (
      !window.matchMedia ||
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches
    ) {
      return;
    }

    let active = null;

    function resetTilt() {
      elements.grid.querySelectorAll(".card").forEach(function (card) {
        card.style.removeProperty("--rx");
        card.style.removeProperty("--ry");
      });

      active = null;
    }

    elements.grid.addEventListener("pointermove", function (event) {
      let target = event.target;

      if (!(target instanceof Element)) return;

      let card = target.closest(".card");

      if (!card) {
        if (active) resetTilt();
        return;
      }

      if (active && active !== card) {
        active.style.removeProperty("--rx");
        active.style.removeProperty("--ry");
      }

      active = card;

      let rect = card.getBoundingClientRect();
      let x = (event.clientX - rect.left) / rect.width - 0.5;
      let y = (event.clientY - rect.top) / rect.height - 0.5;

      card.style.setProperty("--ry", (x * 4).toFixed(2) + "deg");
      card.style.setProperty("--rx", (-y * 3).toFixed(2) + "deg");
    });

    elements.grid.addEventListener("pointerleave", resetTilt);
  }

  function renderAlbum() {
    let photos = state.photos;
    let count = photos.length;

    elements.albumKicker.textContent = state.isDemo
      ? "Álbum de ejemplo"
      : "Hoja de contacto";
    elements.albumTitle.textContent =
      (state.album && state.album.title) || "Fotocap";

    elements.album.classList.toggle("is-demo", state.isDemo);
    elements.demo.hidden = !state.isDemo;

    elements.photoCount.textContent = pad(count) + (count === 1 ? " foto" : " fotos");
    elements.photoCount.hidden = false;

    setAlbumMeta(count);

    elements.downloadAll.hidden = count <= 1;

    let cards = null;

    if (count === 0) {
      currentCards = [];
      elements.grid.replaceChildren();
      elements.grid.classList.remove("is-masonry", "is-single-grid");

      let empty = document.createElement("div");
      empty.className = "empty-album";

      let emptyKicker = document.createElement("p");
      emptyKicker.className = "kicker";
      emptyKicker.textContent = "Archivo vacío";

      let emptyTitle = document.createElement("p");
      emptyTitle.className = "empty-title";
      emptyTitle.textContent = "Este álbum todavía no tiene fotos.";

      empty.appendChild(emptyKicker);
      empty.appendChild(emptyTitle);
      elements.grid.appendChild(empty);
    } else {
      cards = photos.map(function (photo, index) {
        return makePhotoCard(photo, index, count);
      });

      currentCards = cards;
    }

    showAlbum();

    if (cards) {
      layoutAlbum(cards);
      observeCards(cards);
      applyAccentFromCover(photos[0]);
    }
  }

  async function loadAlbum() {
    let manifestPath =
      state.albumsFolder + "/" + albumId + "/album.json";
    let manifestUrl = publicUrl(manifestPath) + "?v=" + Date.now();

    try {
      let response = await fetch(manifestUrl, { cache: "no-store" });

      if (!response.ok) {
        if (response.status === 404 || response.status === 400) {
          showDemo();
          return;
        }

        showDemo();
        return;
      }

      let manifest = await response.json();

      if (!manifest || !Array.isArray(manifest.photos)) {
        showDemo();
        return;
      }

      state.isDemo = false;
      state.album = manifest;
      state.photos = manifest.photos.filter(function (photo) {
        return photo && typeof photo.path === "string" && photo.path.length > 0;
      });

      renderAlbum();
    } catch (error) {
      console.error(error);
      showDemo();
    }
  }

  /* ----------------------------------------------------------------------- */
  /* VISOR                                                                    */
  /* ----------------------------------------------------------------------- */

  function showLightboxPhoto(index) {
    let total = state.photos.length;

    if (total === 0) return;

    state.activeIndex = ((index % total) + total) % total;

    let photo = state.photos[state.activeIndex];
    state.activePhoto = photo;

    elements.lightboxImage.src = photoUrl(photo.path);
    elements.lightboxImage.alt = "Foto " + (state.activeIndex + 1);
    elements.lightboxCaption.textContent = photoSpecs(photo);
    elements.lightboxCounter.textContent =
      pad(state.activeIndex + 1) + " / " + pad(total);

    let single = total <= 1;
    elements.lightboxPrev.hidden = single;
    elements.lightboxNext.hidden = single;
  }

  function openLightbox(index) {
    if (state.photos.length === 0) return;

    state.lastFocused = document.activeElement;

    showLightboxPhoto(index);

    elements.lightbox.hidden = false;
    document.body.classList.add("no-scroll");
    elements.lightboxClose.focus();
  }

  function closeLightbox() {
    if (elements.lightbox.hidden) return;

    elements.lightbox.hidden = true;
    elements.lightboxImage.removeAttribute("src");
    state.activePhoto = null;
    state.activeIndex = -1;
    document.body.classList.remove("no-scroll");

    if (state.lastFocused && typeof state.lastFocused.focus === "function") {
      state.lastFocused.focus();
    }
  }

  /* ----------------------------------------------------------------------- */
  /* DESCARGAS                                                                */
  /* ----------------------------------------------------------------------- */

  async function fetchBlob(url) {
    let response = await fetch(url, { cache: "no-store" });

    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }

    return response.blob();
  }

  function triggerDownload(blob, fileName) {
    let url = URL.createObjectURL(blob);
    let anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 10000);
  }

  async function downloadPhoto(photo) {
    let url = photoUrl(photo.path);
    let index = state.photos.indexOf(photo);
    let fileName = downloadName(photo, index >= 0 ? index : 0);

    setStatus("Preparando descarga...");

    try {
      let blob = await fetchBlob(url);
      triggerDownload(blob, fileName);
      setStatus("Descarga lista.", 3000);
    } catch (error) {
      console.warn("No se pudo forzar la descarga", error);
      window.open(url, "_blank", "noopener");
      setStatus(
        "No se pudo forzar la descarga; se abrió la imagen en otra pestaña.",
        5000,
      );
    }
  }

  async function downloadAll() {
    if (state.downloadingAll || state.photos.length === 0) return;

    if (state.photos.length === 1) {
      await downloadPhoto(state.photos[0]);
      return;
    }

    if (!window.JSZip) {
      setStatus(
        "No se pudo cargar el generador de ZIP. Descarga las fotos una a una.",
        8000,
      );
      return;
    }

    state.downloadingAll = true;
    elements.downloadAll.disabled = true;

    let total = state.photos.length;
    let downloaded = 0;
    let failed = 0;

    try {
      let zip = new window.JSZip();

      for (let index = 0; index < total; index++) {
        let photo = state.photos[index];
        setStatus("Descargando " + (index + 1) + " de " + total + "...");

        try {
          let blob = await fetchBlob(photoUrl(photo.path));
          let name = downloadName(photo, index);

          zip.file(name, blob);
          downloaded++;
        } catch (error) {
          console.warn("No se pudo descargar", photo.path, error);
          failed++;
        }
      }

      if (downloaded === 0) {
        setStatus(
          "No se pudo descargar ninguna foto. Revisa tu conexión.",
          8000,
        );
        return;
      }

      setStatus("Creando el archivo ZIP...");

      let zipBlob = await zip.generateAsync({ type: "blob" });
      let zipName =
        "Fotocap_" +
        (state.album && state.album.albumId ? state.album.albumId : albumId) +
        "_" +
        new Date().toISOString().slice(0, 10) +
        ".zip";

      triggerDownload(zipBlob, zipName);

      if (failed > 0) {
        setStatus(
          "ZIP listo: " +
            downloaded +
            " de " +
            total +
            " fotos. " +
            failed +
            " no se pudieron descargar.",
          8000,
        );
      } else {
        setStatus("ZIP listo con " + downloaded + " fotos.", 6000);
      }
    } catch (error) {
      console.error(error);
      setStatus(
        "No se pudo crear el ZIP. Intenta descargar las fotos una a una.",
        8000,
      );
    } finally {
      state.downloadingAll = false;
      elements.downloadAll.disabled = false;
    }
  }

  /* ----------------------------------------------------------------------- */
  /* INICIALIZACIÓN                                                           */
  /* ----------------------------------------------------------------------- */

  function init() {
    setupCardTilt();

    window.addEventListener("resize", function () {
      if (window.innerWidth === lastLayoutWidth) return;

      window.clearTimeout(masonryTimer);

      masonryTimer = window.setTimeout(function () {
        if (currentCards.length > 0) {
          layoutAlbum(currentCards);
        }
      }, 180);
    });

    elements.downloadAll.addEventListener("click", function () {
      void downloadAll();
    });

    elements.lightboxClose.addEventListener("click", closeLightbox);

    elements.lightboxPrev.addEventListener("click", function () {
      showLightboxPhoto(state.activeIndex - 1);
    });

    elements.lightboxNext.addEventListener("click", function () {
      showLightboxPhoto(state.activeIndex + 1);
    });

    elements.lightbox.addEventListener("click", function (event) {
      if (event.target === elements.lightbox) {
        closeLightbox();
      }
    });

    elements.lightboxDownload.addEventListener("click", function () {
      if (state.activePhoto) {
        void downloadPhoto(state.activePhoto);
      }
    });

    document.addEventListener("keydown", function (event) {
      if (elements.lightbox.hidden) return;

      if (event.key === "Escape") {
        closeLightbox();
        return;
      }

      if (state.photos.length <= 1) return;

      if (event.key === "ArrowLeft") {
        showLightboxPhoto(state.activeIndex - 1);
      } else if (event.key === "ArrowRight") {
        showLightboxPhoto(state.activeIndex + 1);
      }
    });

    if (!state.supabaseUrl || !state.bucket) {
      showDemo();
      return;
    }

    if (!albumId) {
      showDemo();
      return;
    }

    if (!ALBUM_ID_PATTERN.test(albumId)) {
      showDemo();
      return;
    }

    void loadAlbum();
  }

  init();
})();
