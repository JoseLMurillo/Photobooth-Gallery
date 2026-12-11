(function () {
  "use strict";

  var config = window.FOTOCAP_CONFIG || {};
  var albumId = new URLSearchParams(window.location.search).get("album");
  var ALBUM_ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

  var elements = {
    loading: document.getElementById("loading"),
    error: document.getElementById("error"),
    errorTitle: document.getElementById("error-title"),
    errorMessage: document.getElementById("error-message"),
    retry: document.getElementById("retry"),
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
    footerYear: document.getElementById("footer-year"),
  };

  var state = {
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
  };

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

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatDate(value) {
    if (!value) return "";

    var date = new Date(value);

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

  function safeFileName(name) {
    var cleaned = String(name || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");

    return cleaned || "foto.jpg";
  }

  function showLoading() {
    elements.loading.hidden = false;
    elements.error.hidden = true;
    elements.album.hidden = true;
  }

  function showError(title, message, canRetry) {
    elements.loading.hidden = true;
    elements.album.hidden = true;
    elements.error.hidden = false;
    elements.errorTitle.textContent = title;
    elements.errorMessage.textContent = message;
    elements.retry.hidden = canRetry === false;
  }

  function showAlbum() {
    elements.loading.hidden = true;
    elements.error.hidden = true;
    elements.album.hidden = false;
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
    var parts = [count + (count === 1 ? " foto" : " fotos")];
    var date = formatDate(state.album && state.album.createdAt);

    if (date) parts.push(date);

    elements.albumMeta.textContent = parts.join(" · ");
  }

  /* ----------------------------------------------------------------------- */
  /* COLOR DE ACENTO A PARTIR DE LA PORTADA                                   */
  /* ----------------------------------------------------------------------- */

  function rgbToHsl(r, g, b) {
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var h = 0;
    var s = 0;
    var l = (max + min) / 2;

    if (max !== min) {
      var d = max - min;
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

    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;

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

    var image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";

    image.onload = function () {
      try {
        var size = 28;
        var canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;

        var context = canvas.getContext("2d", {
          willReadFrequently: true,
        });

        if (!context) return;

        context.drawImage(image, 0, 0, size, size);

        var pixels = context.getImageData(0, 0, size, size).data;
        var totalR = 0;
        var totalG = 0;
        var totalB = 0;
        var totalWeight = 0;

        for (var i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] < 180) continue;

          var r = pixels[i] / 255;
          var g = pixels[i + 1] / 255;
          var b = pixels[i + 2] / 255;
          var max = Math.max(r, g, b);
          var min = Math.min(r, g, b);
          var lightness = (max + min) / 2;
          var delta = max - min;
          var saturation =
            delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));

          if (saturation < 0.16 || lightness < 0.1 || lightness > 0.92) {
            continue;
          }

          var weight =
            saturation * (1 - Math.abs(lightness - 0.55) * 1.35);

          if (weight <= 0) continue;

          totalR += r * weight;
          totalG += g * weight;
          totalB += b * weight;
          totalWeight += weight;
        }

        if (totalWeight <= 0) return;

        var hsl = rgbToHsl(
          totalR / totalWeight,
          totalG / totalWeight,
          totalB / totalWeight,
        );

        var hue = hsl[0] * 360;
        var saturation = clamp(hsl[1], 0.5, 0.8) * 100;
        var lightness = clamp(hsl[2], 0.58, 0.72) * 100;
        var rgb = hslToRgb(hue / 360, saturation / 100, lightness / 100);
        var luminance =
          0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

        var root = document.documentElement;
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

    image.src = publicUrl(photo.path);
  }

  /* ----------------------------------------------------------------------- */
  /* TARJETAS                                                                 */
  /* ----------------------------------------------------------------------- */

  function makePhotoCard(photo, index, total) {
    var ratio =
      photo.width && photo.height ? photo.width / photo.height : 1.5;
    var orientation =
      ratio >= 1.15
        ? "is-landscape"
        : ratio <= 0.85
          ? "is-portrait"
          : "is-square";

    var card = document.createElement("article");
    card.className = "card " + orientation;

    if (total === 1) {
      card.classList.add("is-single");
    }

    card.style.setProperty("--ratio", ratio.toFixed(4));
    card.style.setProperty("--i", String(index));

    var thumb = document.createElement("button");
    thumb.type = "button";
    thumb.className = "thumb";
    thumb.setAttribute(
      "aria-label",
      "Ver " + (photo.name || "foto " + (index + 1)),
    );

    var image = document.createElement("img");
    image.loading = index === 0 ? "eager" : "lazy";
    image.decoding = "async";
    image.alt = photo.name || "Foto " + (index + 1);
    image.src = publicUrl(photo.path);

    image.addEventListener("error", function () {
      thumb.classList.add("broken");
      image.style.display = "none";
    });

    var frameIndex = document.createElement("span");
    frameIndex.className = "frame-index";
    frameIndex.textContent = pad(index + 1);
    frameIndex.setAttribute("aria-hidden", "true");

    thumb.appendChild(image);
    thumb.appendChild(frameIndex);
    thumb.addEventListener("click", function () {
      openLightbox(index);
    });

    var meta = document.createElement("div");
    meta.className = "card-meta";

    var name = document.createElement("strong");
    name.className = "card-name";
    name.textContent = photo.name || "Foto " + (index + 1);
    name.title = name.textContent;

    var specs = document.createElement("span");
    specs.className = "card-specs";
    var pieces = [];

    var size = formatBytes(photo.size);
    if (size) pieces.push(size);

    if (photo.width && photo.height) {
      pieces.push(photo.width + " × " + photo.height);
    }

    specs.textContent = pieces.join(" · ");

    var download = document.createElement("button");
    download.type = "button";
    download.className = "card-download";
    download.textContent = "Descargar";
    download.addEventListener("click", function (event) {
      event.stopPropagation();
      void downloadPhoto(photo);
    });

    meta.appendChild(name);
    meta.appendChild(specs);
    meta.appendChild(download);

    card.appendChild(thumb);
    card.appendChild(meta);

    return card;
  }

  function cardRatio(card) {
    var value = parseFloat(card.style.getPropertyValue("--ratio"));

    return Number.isFinite(value) && value > 0 ? value : 1.5;
  }

  function appendRow(container, cards) {
    var row = document.createElement("div");
    row.className = "contact-row";

    row.style.gridTemplateColumns = cards
      .map(function (card) {
        return clamp(cardRatio(card), 0.45, 2.2) + "fr";
      })
      .join(" ");

    cards.forEach(function (card) {
      row.appendChild(card);
    });

    container.appendChild(row);
  }

  function renderAlbum() {
    var photos = state.photos;
    var count = photos.length;

    elements.albumKicker.textContent = "Hoja de contacto";
    elements.albumTitle.textContent =
      (state.album && state.album.title) || "Fotocap";

    elements.photoCount.textContent = pad(count) + (count === 1 ? " foto" : " fotos");
    elements.photoCount.hidden = false;

    setAlbumMeta(count);

    elements.downloadAll.hidden = count <= 1;
    elements.grid.replaceChildren();
    elements.grid.classList.remove("has-rows");

    if (count === 0) {
      var empty = document.createElement("div");
      empty.className = "empty-album";

      var emptyKicker = document.createElement("p");
      emptyKicker.className = "kicker";
      emptyKicker.textContent = "Archivo vacío";

      var emptyTitle = document.createElement("p");
      emptyTitle.className = "empty-title";
      emptyTitle.textContent = "Este álbum todavía no tiene fotos.";

      empty.appendChild(emptyKicker);
      empty.appendChild(emptyTitle);
      elements.grid.appendChild(empty);
    } else {
      var cards = photos.map(function (photo, index) {
        return makePhotoCard(photo, index, count);
      });

      var featureFirst = count === 3 && cardRatio(cards[0]) >= 1.15;
      var useRows = count === 2 || count === 4 || featureFirst;

      if (useRows) {
        elements.grid.classList.add("has-rows");

        if (featureFirst) {
          appendRow(elements.grid, [cards[0]]);
          appendRow(elements.grid, cards.slice(1));
        } else {
          for (var index = 0; index < cards.length; index += 2) {
            appendRow(elements.grid, cards.slice(index, index + 2));
          }
        }
      } else {
        cards.forEach(function (card) {
          elements.grid.appendChild(card);
        });
      }

      applyAccentFromCover(photos[0]);
    }

    showAlbum();
  }

  async function loadAlbum() {
    var manifestPath =
      state.albumsFolder + "/" + albumId + "/album.json";
    var manifestUrl = publicUrl(manifestPath) + "?v=" + Date.now();

    try {
      var response = await fetch(manifestUrl, { cache: "no-store" });

      if (!response.ok) {
        if (response.status === 404 || response.status === 400) {
          showError(
            "Álbum no encontrado",
            "Este álbum no existe, todavía no está listo o fue eliminado.",
            false,
          );
          return;
        }

        showError(
          "No se pudo abrir el álbum",
          "El servidor respondió con un error " + response.status + ".",
          true,
        );
        return;
      }

      var manifest = await response.json();

      if (!manifest || !Array.isArray(manifest.photos)) {
        showError(
          "Álbum no válido",
          "El índice del álbum no tiene el formato esperado.",
          false,
        );
        return;
      }

      state.album = manifest;
      state.photos = manifest.photos.filter(function (photo) {
        return photo && typeof photo.path === "string" && photo.path.length > 0;
      });

      renderAlbum();
    } catch (error) {
      console.error(error);
      showError(
        "No se pudo cargar la galería",
        "Revisa tu conexión a internet e inténtalo de nuevo.",
        true,
      );
    }
  }

  /* ----------------------------------------------------------------------- */
  /* VISOR                                                                    */
  /* ----------------------------------------------------------------------- */

  function showLightboxPhoto(index) {
    var total = state.photos.length;

    if (total === 0) return;

    state.activeIndex = ((index % total) + total) % total;

    var photo = state.photos[state.activeIndex];
    state.activePhoto = photo;

    elements.lightboxImage.src = publicUrl(photo.path);
    elements.lightboxImage.alt =
      photo.name || "Foto " + (state.activeIndex + 1);
    elements.lightboxCaption.textContent =
      photo.name || "Foto " + (state.activeIndex + 1);
    elements.lightboxCounter.textContent =
      pad(state.activeIndex + 1) + " / " + pad(total);

    var single = total <= 1;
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
    var response = await fetch(url, { cache: "no-store" });

    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }

    return response.blob();
  }

  function triggerDownload(blob, fileName) {
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement("a");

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
    var url = publicUrl(photo.path);
    var fileName = safeFileName(
      photo.name || "foto-" + Date.now() + ".jpg",
    );

    setStatus("Preparando descarga...");

    try {
      var blob = await fetchBlob(url);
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

    var total = state.photos.length;
    var downloaded = 0;
    var failed = 0;

    try {
      var zip = new window.JSZip();

      for (var index = 0; index < total; index++) {
        var photo = state.photos[index];
        setStatus("Descargando " + (index + 1) + " de " + total + "...");

        try {
          var blob = await fetchBlob(publicUrl(photo.path));
          var name =
            pad(index + 1) +
            "-" +
            safeFileName(photo.name || "foto-" + (index + 1) + ".jpg");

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

      var zipBlob = await zip.generateAsync({ type: "blob" });
      var zipName =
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
    elements.footerYear.textContent = String(new Date().getFullYear());

    elements.retry.addEventListener("click", function () {
      window.location.reload();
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
      showError(
        "Galería no configurada",
        "Falta la URL de Supabase en config.js.",
        false,
      );
      return;
    }

    if (!albumId) {
      showError(
        "Escanea un QR de Fotocap",
        "Este enlace no incluye un álbum. Escanea el código QR que te dieron para ver tus fotos.",
        false,
      );
      return;
    }

    if (!ALBUM_ID_PATTERN.test(albumId)) {
      showError(
        "Enlace no válido",
        "El identificador del álbum no es válido.",
        false,
      );
      return;
    }

    void loadAlbum();
  }

  init();
})();
