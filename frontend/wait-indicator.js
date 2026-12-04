(function () {
  "use strict";

  var chat = document.getElementById("chat");
  var form = document.getElementById("chat-form");
  var input = document.getElementById("user-input");
  var send = document.getElementById("send-btn");
  var banner = document.getElementById("verdict-banner");
  var restart = document.getElementById("restart-btn");
  var quit = document.getElementById("quit-btn");
  if (!chat || !form || !input) return;

  var indicator = null;
  var safetyTimer = null;

  function canSend() {
    if (input.disabled || (send && send.disabled)) return false;
    if (!input.value.trim()) return false;
    if (banner && !banner.classList.contains("hidden")) return false;
    return true;
  }

  function stop() {
    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (indicator && indicator.parentNode) {
      indicator.parentNode.removeChild(indicator);
    }
    indicator = null;
  }

  function start() {
    if (indicator || !canSend()) return;

    indicator = document.createElement("div");
    indicator.className = "msg thinking";
    indicator.setAttribute("role", "status");
    indicator.innerHTML =
      '<span class="spinner" aria-hidden="true"></span>' +
      '<span class="thinking-label">Le Conservateur analyse ta réponse…</span>';

    setTimeout(function () {
      if (!indicator) return;
      var sysMsgs = chat.querySelectorAll(".msg.system");
      sysMsgs.forEach(function (el) {
        if (el.textContent && el.textContent.indexOf("analyse") !== -1) {
          el.remove();
        }
      });
      chat.appendChild(indicator);
      chat.scrollTop = chat.scrollHeight;
    }, 0);

    safetyTimer = setTimeout(stop, 60000);
  }

  form.addEventListener("submit", start);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) start();
  });

  new MutationObserver(function (mutations) {
    if (!indicator) return;
    mutations.forEach(function (m) {
      m.addedNodes.forEach(function (node) {
        if (node === indicator || node.nodeType !== 1) return;
        if (node.classList.contains("detective")) {
          stop();
        } else if (indicator.parentNode) {
          chat.appendChild(indicator);
          chat.scrollTop = chat.scrollHeight;
        }
      });
    });
  }).observe(chat, { childList: true });

  if (banner) {
    new MutationObserver(function () {
      if (!banner.classList.contains("hidden")) stop();
    }).observe(banner, { attributes: true, attributeFilter: ["class"] });
  }
  if (restart) restart.addEventListener("click", stop);
  if (quit) quit.addEventListener("click", stop);
})();