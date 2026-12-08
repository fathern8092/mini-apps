(function (root) {
  "use strict";

  function init(shopping) {
    const list = document.getElementById("recipe-list");
    let press = null;
    let consumedPress = false;

    function stopPress() {
      if (press) clearTimeout(press.timer);
      press = null;
    }

    document.addEventListener("pointerdown", event => {
      stopPress();
      consumedPress = false;
      const card = event.target.closest(".recipe-card");
      if (!card || card.hasAttribute("aria-checked") || !list.contains(card) || !event.isPrimary || event.button !== 0 ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, touch: event.pointerType !== "mouse" };
      press.timer = setTimeout(() => {
        if (card.isConnected && !card.hidden && !document.getElementById("home-view").hidden) {
          consumedPress = true;
          shopping.chooseFromLibrary(card);
        }
        stopPress();
      }, 500);
    });
    window.addEventListener("pointermove", event => {
      if (press && press.id === event.pointerId &&
          Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) stopPress();
    });
    for (const type of ["pointerup", "pointercancel", "scroll"]) {
      window.addEventListener(type, stopPress, true);
    }
    window.addEventListener("blur", stopPress);
    document.addEventListener("visibilitychange", stopPress);
    list.addEventListener("contextmenu", event => {
      if (press?.touch || consumedPress) event.preventDefault();
    });
    document.addEventListener("click", event => {
      if (consumedPress && event.detail > 0) {
        consumedPress = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  }

  root.RecipeHomeSelection = { init };
})(window);
