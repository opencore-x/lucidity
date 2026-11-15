export function observeVisibility(element: Element, changed: (visible: boolean) => void) {
  let intersects = false;
  const update = () => changed(intersects && !document.hidden);
  const observer = new IntersectionObserver(([entry]) => {
    intersects = entry?.isIntersecting ?? false;
    update();
  });
  observer.observe(element);
  document.addEventListener('visibilitychange', update);
  return () => {
    observer.disconnect();
    document.removeEventListener('visibilitychange', update);
  };
}
