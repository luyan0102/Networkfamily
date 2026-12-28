(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let overlay = null;
  let lastFocus = null;
  let ready = false;

  function ensureOverlay() {
    if (overlay?.isConnected) return overlay;
    overlay = $('nfHelpOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'nfHelpOverlay';
      overlay.className = 'nf-help-overlay';
      overlay.hidden = true;
      overlay.innerHTML = `
        <section class="nf-help-dialog" role="dialog" aria-modal="true" aria-labelledby="nfHelpTitle">
          <header class="nf-help-head">
            <div>
              <span class="eyebrow">PLATFORM GUIDE</span>
              <h2 id="nfHelpTitle">平台使用说明</h2>
              <p>从 BOM 到落位、资产与运维的完整操作逻辑与常见问题</p>
            </div>
            <button class="nf-help-close" type="button" data-help-close aria-label="关闭使用说明">×</button>
          </header>
          <div class="nf-help-layout">
            <nav class="nf-help-toc" aria-label="使用说明目录">
              <strong>目录</strong>
              <div class="nf-help-toc-list" data-help-toc></div>
            </nav>
            <article class="nf-help-content" data-help-content tabindex="0"></article>
          </div>
        </section>`;
      document.body.append(overlay);
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
        if (event.target.closest('[data-help-close]')) close();
      });
    }
    return overlay;
  }

  function fillContent(content) {
    const html = typeof global.NF_HELP_HTML === 'string' && global.NF_HELP_HTML
      ? global.NF_HELP_HTML
      : '<h2>平台使用说明</h2><p>使用说明内容尚未生成，请先运行 <code>python3 scripts/build-help-content.py</code>。</p>';
    content.innerHTML = html;
    content.querySelectorAll('a').forEach((anchor) => {
      const href = anchor.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        return;
      }
      const reference = document.createElement('span');
      reference.className = 'nf-help-ref';
      reference.textContent = anchor.textContent;
      if (href) reference.title = href;
      anchor.replaceWith(reference);
    });
  }

  function buildToc(content) {
    const toc = overlay.querySelector('[data-help-toc]');
    if (!toc) return;
    toc.replaceChildren();
    content.querySelectorAll('h2, h3').forEach((heading) => {
      if (!heading.id) return;
      const link = document.createElement('a');
      link.className = 'nf-help-toc-item nf-help-toc-item--' + heading.tagName.toLowerCase();
      link.href = '#' + heading.id;
      link.textContent = heading.textContent;
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
        content.scrollTo({ top: Math.max(0, heading.offsetTop - 14), behavior: reduce ? 'auto' : 'smooth' });
      });
      toc.append(link);
    });
  }

  function trapFocus(event) {
    if (!overlay || overlay.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = overlay.querySelector('.nf-help-dialog');
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], [tabindex="0"]'))
      .filter((element) => !element.hidden && element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!dialog.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function open() {
    const host = ensureOverlay();
    if (!ready) {
      const content = host.querySelector('[data-help-content]');
      fillContent(content);
      buildToc(content);
      ready = true;
    }
    lastFocus = document.activeElement;
    host.hidden = false;
    document.body.classList.add('nf-help-open');
    const shell = document.querySelector('.app-shell');
    if (shell) {
      shell.inert = true;
      shell.setAttribute('aria-hidden', 'true');
    }
    const button = $('nfHelpButton');
    if (button) button.setAttribute('aria-expanded', 'true');
    const content = host.querySelector('[data-help-content]');
    if (content) content.scrollTop = 0;
    global.requestAnimationFrame?.(() => host.querySelector('[data-help-close]')?.focus({ preventScroll: true }));
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.classList.remove('nf-help-open');
    const shell = document.querySelector('.app-shell');
    if (shell) {
      shell.inert = false;
      shell.removeAttribute('aria-hidden');
    }
    const button = $('nfHelpButton');
    if (button) button.setAttribute('aria-expanded', 'false');
    if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
  }

  function init() {
    const button = $('nfHelpButton');
    if (button) button.addEventListener('click', open);
    document.addEventListener('keydown', trapFocus);
    if (global.location?.hash === '#help') open();
  }

  global.HelpCenter = { open, close };
  global.NF = global.NF || {};
  global.NF.help = global.HelpCenter;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
