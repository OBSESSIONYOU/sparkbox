export function createApiClient(ctx) {
  const {
    state,
    API_REQUEST_TIMEOUT_MS,
    REQUEST_TIMEOUT_MESSAGE,
    REQUEST_CANCELED_MESSAGE,
    OFFLINE_MESSAGE,
    NETWORK_ERROR_MESSAGE,
    REQUEST_RATE_LIMIT_MESSAGE,
    REQUEST_FORBIDDEN_MESSAGE,
    BACKEND_UNAVAILABLE_MESSAGE,
    DEFAULT_REQUEST_FAILED_MESSAGE
  } = ctx;

  function getFriendlyErrorMessage(error, fallback) {
    if (error && (error.status === 401 || error.status === 403)) {
      return "管理员口令无效或已过期，请重新进入管理员模式。";
    }

    if (error && error.status === 409) {
      return "这个网址已经被另一条收藏使用了，换一个完整网址或先编辑原收藏。";
    }

    if (error && error.message) {
      return error.message;
    }

    return fallback || "操作失败，请稍后再试。";
  }

  async function requestJson(url, options) {
    var authGeneration = state.authGeneration;
    var protectedRequest = Boolean(state.adminToken) && url !== "/api/admin/session";
    var requestOptions = Object.assign({}, options || {});
    if (!requestOptions.credentials) {
      requestOptions.credentials = "include";
    }
    var timeoutMs = Number(requestOptions.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      timeoutMs = API_REQUEST_TIMEOUT_MS;
    }
    delete requestOptions.timeoutMs;

    var externalSignal = requestOptions.signal;
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timeoutId = null;
    var timedOut = false;
    var listeningForExternalAbort = false;
    var abortFromExternal = function () {
      controller.abort();
    };

    if (controller) {
      requestOptions.signal = controller.signal;
      if (externalSignal && externalSignal.aborted) {
        controller.abort();
      } else if (externalSignal && typeof externalSignal.addEventListener === "function") {
        externalSignal.addEventListener("abort", abortFromExternal, { once: true });
        listeningForExternalAbort = true;
      }

      timeoutId = setTimeout(function () {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }

    try {
      var response = await fetch(url, requestOptions);
      var body = await response.json().catch(function () {
        return {};
      });

      if (protectedRequest && (authGeneration !== state.authGeneration || !state.adminToken)) {
        var canceled = new Error("管理员会话已变更，本次结果不再写入页面。");
        canceled.stale = true;
        throw canceled;
      }

      if (!response.ok) {
        var error = new Error(getRequestErrorMessage(body, response.status));
        error.status = response.status;
        if (body.existingId) error.existingId = String(body.existingId);
        throw error;
      }

      return body;
    } catch (error) {
      if (timedOut) {
        throw new Error(REQUEST_TIMEOUT_MESSAGE);
      }
      if (error && error.name === "AbortError") {
        throw new Error(REQUEST_CANCELED_MESSAGE);
      }
      if (typeof navigator === "undefined" || !navigator.onLine) {
        throw new Error(OFFLINE_MESSAGE);
      }
      if (isLikelyNetworkError(error)) {
        throw new Error(NETWORK_ERROR_MESSAGE);
      }
      throw error;
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (
        listeningForExternalAbort &&
        externalSignal &&
        typeof externalSignal.removeEventListener === "function"
      ) {
        externalSignal.removeEventListener("abort", abortFromExternal);
      }
    }
  }

  function isLikelyNetworkError(error) {
    if (!error) {
      return false;
    }
    if (error.name === "TypeError") {
      return true;
    }
    return /(failed to fetch|networkerror|network request failed|network is down|ERR_NETWORK|ERR_INTERNET_DISCONNECTED)/i.test(
      String(error.message || "")
    );
  }

  function getRequestErrorMessage(body, status) {
    var message = String(body && body.error ? body.error : "").trim();
    if (Number(status) === 429) {
      return message || REQUEST_RATE_LIMIT_MESSAGE;
    }
    if (Number(status) === 403) {
      return message || REQUEST_FORBIDDEN_MESSAGE;
    }
    if (
      Number(status) >= 500 &&
      /D1_ERROR|SQLITE_ERROR|SQLITE_CONSTRAINT|no such table|internal server error|wrangler/i.test(message)
    ) {
      return BACKEND_UNAVAILABLE_MESSAGE;
    }
    if (Number(status) >= 500) {
      return BACKEND_UNAVAILABLE_MESSAGE;
    }
    return message || DEFAULT_REQUEST_FAILED_MESSAGE;
  }

  return {
    getFriendlyErrorMessage,
    requestJson,
    isLikelyNetworkError,
    getRequestErrorMessage
  };
}
