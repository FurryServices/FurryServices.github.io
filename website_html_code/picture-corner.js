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
  function updateImage() {
    const fileName = images[currentIndex];
    image.classList.remove("picture-arrive");
    void image.offsetWidth;
    image.src = new URL(`pics/tab_pictures/${fileName}`, scriptUrl).href;
    image.alt = `Furry Services photo ${currentIndex + 1} of ${images.length}`;
    image.classList.add("picture-arrive");
    position.textContent = `${currentIndex + 1} / ${images.length}`;
  }

  function stopRotation() {
    // Clear and replace the interval whenever playback state or the gallery changes to avoid duplicate timers.
    window.clearInterval(rotationTimer);
    rotationTimer = undefined;
  }

  function startRotation() {
    stopRotation();
    if (!paused && images.length > 1) {
      rotationTimer = window.setInterval(() => {
        currentIndex = (currentIndex + 1) % images.length;
        updateImage();
      }, rotationDelay);
    }
  }

  function setPaused(nextPaused) {
    paused = nextPaused;
    toggle.textContent = paused ? "Play" : "Pause";
    toggle.setAttribute("aria-pressed", String(paused));
    toggle.setAttribute("aria-label", paused ? "Resume slideshow" : "Pause slideshow");
    startRotation();
  }

  function moveBy(offset) {
    // Modulo navigation wraps both directions across the manifest instead of clamping at the endpoints.
    currentIndex = (currentIndex + offset + images.length) % images.length;
    updateImage();
    startRotation();
  }

  previous.addEventListener("click", () => moveBy(-1));
  next.addEventListener("click", () => moveBy(1));
  toggle.addEventListener("click", () => setPaused(!paused));

  document.querySelector(".picture-stage").addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") moveBy(-1);
    if (event.key === "ArrowRight") moveBy(1);
  });

  async function loadGallery() {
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
