export function detectMobileDevice() {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      isMobile: false,
      isIOS: false,
      isAndroid: false,
      isTablet: false,
      viewportWidth: 0,
      viewportHeight: 0,
    };
  }

  const userAgent = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(userAgent);
  const isTablet = isIOS
    ? /iPad/.test(userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    : /Tablet/i.test(userAgent);
  const narrowViewport = window.innerWidth <= 768;
  const coarsePointer = typeof window.matchMedia === "function"
    && window.matchMedia("(pointer: coarse)").matches;

  return {
    isMobile: isIOS || isAndroid || narrowViewport || coarsePointer,
    isIOS,
    isAndroid,
    isTablet,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  };
}

export function initializeMobileLayout() {
  if (typeof document === "undefined") return detectMobileDevice();

  const device = detectMobileDevice();
  const root = document.documentElement;
  root.dataset.mobileLayout = device.isMobile ? "true" : "false";
  root.dataset.ios = device.isIOS ? "true" : "false";
  root.dataset.android = device.isAndroid ? "true" : "false";
  root.dataset.tablet = device.isTablet ? "true" : "false";

  if (!window.__wrsMobileLayoutListenerAttached) {
    window.__wrsMobileLayoutListenerAttached = true;
    let resizeTimer = 0;
    const refresh = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(initializeMobileLayout, 150);
    };
    window.addEventListener("resize", refresh, { passive: true });
  }

  return device;
}
