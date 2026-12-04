/**
 * jsdom's <dialog> has no modal API. Model just what the app relies on: the
 * open flag, and `close()` firing the close event the components listen for.
 */
export function polyfillDialog() {
  HTMLDialogElement.prototype.showModal ??= function showModal(
    this: HTMLDialogElement,
  ) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close(
    this: HTMLDialogElement,
  ) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}
