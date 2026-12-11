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
    albumTitle: document.getElementById("album-title"),
    albumMeta: document.getElementById("album-meta"),
    photoCount: document.getElementById("photo-count"),
    grid: document.getElementById("grid"),
    downloadAll: document.getElementById("download-all"),
    downloadStatus: document.getElementById("download-status"),
    lightbox: document.getElementById("lightbox"),
    lightboxImage: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    lightboxDownload: document.getElementById("lightbox-download"),
    lightboxClose: document.getElementById("lightbox-close"),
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
    var parts = [
      count + (count === 1 ? " foto" : " fotos"),
    ];
    var date = formatDate(state.album && state.album.createdAt);

    if (date) parts.push(date);

    elements.albumMeta.textContent = parts.join(" · ");
  }

  function makePhotoCard(photo, index) {
    var card = document.createElement("article");
    card.className = "card";

    var thumb = document.createElement("button");
    thumb.type = "button";
    thumb.className = "thumb";
    thumb.setAttribute(
      "aria-label",
      "Ver " + (photo.name || "foto " + (index + 1)),
    );

    var image = document.createElement("img");
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = photo.name || "Foto " + (index + 1);
    image.src = publicUrl(photo.path);

    image.addEventListener("error", function () {
      thumb.classList.add("broken");
    });

    thumb.appendChild(image);
    thumb.addEventListener("click", function () {
      openLightbox(photo, index);
    });

    var info = document.createElement("div");
    info.className = "card-info";

    var name = document.createElement("strong");
    name.textContent = photo.name || "Foto " + (index + 1);
    name.title = name.textContent;

    var details = document.createElement("span");
    var pieces = [];

    var size = formatBytes(photo.size);
    if (size) pieces.push(size);

    if (photo.width && photo.height) {
      pieces.push(photo.width + " × " + photo.height);
    }

    details.textContent = pieces.join(" · ");

    info.appendChild(name);
    info.appendChild(details);

    var download = document.createElement("button");
    download.type = "button";
    download.className = "download";
    download.textContent = "Descargar";
    download.addEventListener("click", function () {
      void downloadPhoto(photo);
    });

    card.appendChild(thumb);
    card.appendChild(info);
    card.appendChild(download);

    return card;
  }

  function renderAlbum() {
    var photos = state.photos;
    var count = photos.length;

    elements.albumTitle.textContent =
      (state.album && state.album.title) || "Fotocap";

    elements.photoCount.textContent =
      count + (count === 1 ? " foto" : " fotos");
    elements.photoCount.hidden = false;

    setAlbumMeta(count);

    elements.downloadAll.hidden = count <= 1;
    elements.grid.replaceChildren();

    if (count === 0) {
      var empty = document.createElement("p");
      empty.className = "status";
      empty.textContent = "Este álbum todavía no tiene fotos.";
      elements.grid.appendChild(empty);
    } else {
      photos.forEach(function (photo, index) {
        elements.grid.appendChild(makePhotoCard(photo, index));
      });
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

  function openLightbox(photo, index) {
    state.activePhoto = photo;
    state.lastFocused = document.activeElement;

    elements.lightboxImage.src = publicUrl(photo.path);
    elements.lightboxImage.alt = photo.name || "Foto " + (index + 1);
    elements.lightboxCaption.textContent =
      photo.name || "Foto " + (index + 1);

    elements.lightbox.hidden = false;
    document.body.classList.add("no-scroll");
    elements.lightboxClose.focus();
  }

  function closeLightbox() {
    if (elements.lightbox.hidden) return;

    elements.lightbox.hidden = true;
    elements.lightboxImage.removeAttribute("src");
    state.activePhoto = null;
    document.body.classList.remove("no-scroll");

    if (state.lastFocused && typeof state.lastFocused.focus === "function") {
      state.lastFocused.focus();
    }
  }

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
            String(index + 1).padStart(2, "0") +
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

  function init() {
    elements.retry.addEventListener("click", function () {
      window.location.reload();
    });

    elements.downloadAll.addEventListener("click", function () {
      void downloadAll();
    });

    elements.lightboxClose.addEventListener("click", closeLightbox);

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
      if (event.key === "Escape" && !elements.lightbox.hidden) {
        closeLightbox();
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
