/* SparkBox 笔记 Markdown 渲染器：零依赖、先转义后生成标签，只输出受支持的元素。 */
(function () {
  "use strict";

  var TRAILING_URL_PUNCTUATION = /[.,;:!?)\]}>'"，。；：！？）】》…]+$/;
  var SAFE_URL_PATTERN = /^(https?:\/\/|mailto:)/i;
  // CJK 字符（含全角标点）视为 URL 边界，避免把紧跟的中文吸进链接。
  var URL_BODY_PATTERN = /[^\s<>"\u0000\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]+/;

  function escapeHtml(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    var value = String(url || "").trim();
    return SAFE_URL_PATTERN.test(value) ? value : "";
  }

  function buildLink(url) {
    return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + "</a>";
  }

  function renderInline(rawText) {
    var escaped = escapeHtml(rawText).replace(/\n/g, "<br>");
    var stash = [];

    function keep(html) {
      stash.push(html);
      return "\u0000" + (stash.length - 1).toString(36) + "\u0000";
    }

    var text = escaped;

    text = text.replace(/`([^`]+)`/g, function (match, code) {
      return keep("<code>" + code + "</code>");
    });

    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (match, alt, url) {
      var src = safeUrl(url);
      if (!src) {
        return match;
      }
      return keep('<img src="' + src + '" alt="' + alt + '" loading="lazy">');
    });

    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (match, label, url) {
      var href = safeUrl(url);
      if (!href) {
        return match;
      }
      return keep('<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + label + "</a>");
    });

    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");

    text = text.replace(/https?:\/\/(?:&(?!quot;|#39;|lt;|gt;)|[^\s<>&"\u0000\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef])+/g, function (url) {
      var trimmed = url.replace(TRAILING_URL_PUNCTUATION, "");
      if (!trimmed) {
        return url;
      }
      return keep(buildLink(trimmed)) + url.slice(trimmed.length);
    });

    return text.replace(/\u0000([0-9a-z]+)\u0000/g, function (match, index) {
      return stash[parseInt(index, 36)] || "";
    });
  }

  function renderMarkdown(source) {
    var text = String(source == null ? "" : source)
      .replace(/\r\n?/g, "\n")
      .replace(/\u0000/g, "")
      .replace(/[\t ]+$/gm, "");
    var lines = text.split("\n");
    var output = [];
    var paragraph = [];
    var index = 0;

    function flushParagraph() {
      if (paragraph.length) {
        output.push("<p>" + renderInline(paragraph.join("\n")) + "</p>");
        paragraph = [];
      }
    }

    while (index < lines.length) {
      var line = lines[index];

      var fence = line.match(/^```[\w-]*\s*$/);
      if (fence) {
        flushParagraph();
        index += 1;
        var codeLines = [];
        while (index < lines.length && !/^```\s*$/.test(lines[index])) {
          codeLines.push(lines[index]);
          index += 1;
        }
        index += 1;
        output.push("<pre><code>" + escapeHtml(codeLines.join("\n")) + "</code></pre>");
        continue;
      }

      if (!line.trim()) {
        flushParagraph();
        index += 1;
        continue;
      }

      var heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        flushParagraph();
        var level = Math.min(heading[1].length + 3, 6);
        output.push("<h" + level + ">" + renderInline(heading[2].trim()) + "</h" + level + ">");
        index += 1;
        continue;
      }

      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        flushParagraph();
        output.push("<hr>");
        index += 1;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        flushParagraph();
        var quoteLines = [];
        while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
          quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
          index += 1;
        }
        output.push("<blockquote><p>" + renderInline(quoteLines.join("\n")) + "</p></blockquote>");
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        flushParagraph();
        var items = [];
        while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
          items.push("<li>" + renderInline(lines[index].replace(/^\s*[-*+]\s+/, "")) + "</li>");
          index += 1;
        }
        output.push("<ul>" + items.join("") + "</ul>");
        continue;
      }

      if (/^\s*\d+(?:[.)]\s+|、\s*)/.test(line)) {
        flushParagraph();
        var orderedItems = [];
        while (index < lines.length && /^\s*\d+(?:[.)]\s+|、\s*)/.test(lines[index])) {
          orderedItems.push("<li>" + renderInline(lines[index].replace(/^\s*\d+(?:[.)]\s+|、\s*)/, "")) + "</li>");
          index += 1;
        }
        output.push("<ol>" + orderedItems.join("") + "</ol>");
        continue;
      }

      paragraph.push(line.trim());
      index += 1;
    }

    flushParagraph();
    return output.join("\n");
  }

  if (typeof window !== "undefined") {
    window.renderMarkdown = renderMarkdown;
  }
})();
