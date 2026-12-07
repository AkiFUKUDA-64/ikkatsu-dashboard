// 予想問題（Markdown＋数式）を画面の中で読むためのビューア。
// marked（Markdown）と KaTeX（数式）は vendor/ に同梱し、開いたときだけ読み込む（CSP は 'self' のまま）。
// 中身は API（ログイン済みのみ）から受け取り、ここには残さない。
var MdView = (function () {
  var V = '?v=1', loading = null;

  function addScript(src) {
    return new Promise(function (ok, ng) {
      var s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = function () { ng(new Error('読み込めませんでした: ' + src)); };
      document.head.appendChild(s);
    });
  }
  function libs() {
    if (!loading) {
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = 'vendor/katex/katex.min.css' + V;
      document.head.appendChild(l);
      loading = Promise.all([addScript('vendor/marked/marked.min.js' + V), addScript('vendor/katex/katex.min.js' + V)])
        .then(setup).catch(function (e) { loading = null; throw e; });
    }
    return loading;
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function tex(src, display) {
    try { return window.katex.renderToString(src, { displayMode: display, throwOnError: false, output: 'html' }); }
    catch (e) { return '<code>' + escHtml(src) + '</code>'; }
  }

  function setup() {
    var m = window.marked;
    m.use({
      gfm: true, breaks: true,
      extensions: [
        { // $$ … $$（複数行可）
          name: 'mathBlock', level: 'block',
          start: function (src) { var i = src.indexOf('$$'); return i < 0 ? undefined : i; },
          tokenizer: function (src) {
            var r = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
            if (r) return { type: 'mathBlock', raw: r[0], text: r[1].trim() };
          },
          renderer: function (t) { return '<div class="md-math">' + tex(t.text, true) + '</div>'; }
        },
        { // $ … $（1行の中）。$$ … $$ が行の途中にあるときも表示用で出す
          name: 'mathInline', level: 'inline',
          start: function (src) { var i = src.indexOf('$'); return i < 0 ? undefined : i; },
          tokenizer: function (src) {
            var r = /^\$\$([^\n]+?)\$\$/.exec(src);
            if (r) return { type: 'mathInline', raw: r[0], text: r[1].trim(), display: true };
            r = /^\$((?:\\.|[^\\$\n])+?)\$/.exec(src);
            if (r) return { type: 'mathInline', raw: r[0], text: r[1].trim(), display: false };
          },
          renderer: function (t) { return t.display ? '<span class="md-math">' + tex(t.text, true) + '</span>' : tex(t.text, false); }
        }
      ],
      renderer: {
        // 生の HTML は文字として見せる（中身は AI が作った文章なので念のため）
        html: function (t) { return escHtml(typeof t === 'string' ? t : t.text || ''); },
        link: function (t) {
          var href = String(t.href || '');
          var label = this.parser.parseInline(t.tokens);
          if (!/^https?:\/\//i.test(href)) return label;
          return '<a href="' + escHtml(href) + '" target="_blank" rel="noopener">' + label + '</a>';
        },
        image: function (t) { return escHtml('[画像: ' + (t.text || t.href || '') + ']'); }
      }
    });
  }

  /** Markdown を HTML にして el に入れる。表は横スクロールの枠で包む */
  function render(el, md) {
    return libs().then(function () {
      el.innerHTML = window.marked.parse(String(md || ''));
      el.querySelectorAll('table').forEach(function (t) {
        var w = document.createElement('div'); w.className = 'md-scroll';
        t.parentNode.insertBefore(w, t); w.appendChild(t);
      });
    });
  }

  return { render: render, libs: libs };
})();
