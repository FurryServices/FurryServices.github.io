/*
 * Run a bounded, accessible picture slideshow from a local JSON manifest.
 * Manual navigation and reduced-motion preferences share the same timer state,
 * while the manifest reload controls the complete set of available photos.
 */
(() => {
  const scriptUrl = new URL(document.currentScript.src);
  const siteRoot = new URL("../", scriptUrl);
  const manifestUrl = new URL("data/picture-corner.json", scriptUrl);
  const image = document.querySelector("#gallery-image");
  const position = document.querySelector("#gallery-position");
  const toggle = document.querySelector("#gallery-toggle");
  const previous = document.querySelector(".picture-previous");
  const next = document.querySelector(".picture-next");
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const rotationDelay = 5000;
  let images = [];
  let currentIndex = 0;
  let paused = prefersReducedMotion;
  let rotationTimer;
  // Refresh the image, accessible description, and position together so all controls reflect the same index.
  function updateImage() {
    const fileName = images[currentIndex];
    image.classList.remove("picture-arrive");
    void image.offsetWidth;
    image.src = new URL(`pics/tab_pictures/${fileName}`, scriptUrl).href;
    image.alt = `Furry Services photo ${currentIndex + 1} of ${images.length}`;
    image.classList.add("picture-arrive");
    position.textContent = `${currentIndex + 1} / ${images.length}`;
  }

  // Stop the current timer before playback state changes so the gallery never runs duplicate intervals.
  function stopRotation() {
    window.clearInterval(rotationTimer);
    rotationTimer = undefined;
  }

  // Start autoplay only when enabled and when more than one image makes rotation meaningful.
  function startRotation() {
    stopRotation();
    if (!paused && images.length > 1) {
      rotationTimer = window.setInterval(() => {
        currentIndex = (currentIndex + 1) % images.length;
        updateImage();
      }, rotationDelay);
    }
  }

  // Keep the playback label, accessibility state, and timer synchronized after a user toggles the slideshow.
  function setPaused(nextPaused) {
    paused = nextPaused;
    toggle.textContent = paused ? "Play" : "Pause";
    toggle.setAttribute("aria-pressed", String(paused));
    toggle.setAttribute("aria-label", paused ? "Resume slideshow" : "Pause slideshow");
    startRotation();
  }

  // Wrap manual navigation in either direction and restart the timer from the newly selected image.
  function moveBy(offset) {
    currentIndex = (currentIndex + offset + images.length) % images.length;
    updateImage();
    startRotation();
  }

  // Manual navigation resets autoplay so the image does not change immediately after a click.
  previous.addEventListener("click", () => moveBy(-1));
  // Keep the Next control on the same wraparound and timer-reset path as Previous.
  next.addEventListener("click", () => moveBy(1));
  // Reflect Play/Pause in the shared timer state and its accessible button label.
  toggle.addEventListener("click", () => setPaused(!paused));

  // Let keyboard users navigate the gallery with arrows while keeping the same wraparound behavior as the buttons.
  document.querySelector(".picture-stage").addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") moveBy(-1);
    if (event.key === "ArrowRight") moveBy(1);
  });

  // Load a fresh manifest, disable controls for an empty gallery, and initialize rotation only after images are ready.
  async function loadGallery() {
    // Fetch the manifest without caching so edits to the image list appear on the next gallery load.
    const response = await fetch(manifestUrl, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Could not load gallery (${response.status}).`);

    const manifest = await response.json();
    images = Array.isArray(manifest.images)
      ? manifest.images.filter((fileName) => typeof fileName === "string" && fileName.length > 0)
      : [];

    if (images.length === 0) {
      position.textContent = "No photos found yet.";
      previous.disabled = true;
      next.disabled = true;
      toggle.disabled = true;
      return;
    }

    previous.disabled = images.length < 2;
    next.disabled = images.length < 2;
    updateImage();
    setPaused(paused);
  }

  loadGallery().catch(() => {
    position.textContent = "Photos could not be loaded. Open this site through an HTTP server and check the photo manifest.";
    previous.disabled = true;
    next.disabled = true;
    toggle.disabled = true;
  });
})();
