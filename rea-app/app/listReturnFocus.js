// One-use navigation intent in this tab. A direct visit or reload starts clean.
export const listReturnUrl = '/#return-to-saved-list';
let requested = false;

export function requestListFocus() {
  requested = true;
}

export function consumeListFocus() {
  const focus = requested;
  requested = false;
  if (!focus || location.pathname + location.search + location.hash !== listReturnUrl) return false;
  // Consume the navigation marker too, so a reload has the ordinary home URL.
  history.replaceState(history.state, '', '/');
  return true;
}
