'use strict';
// 掲示板 (bbs-worker の API を使う)。ROM やセーブの解析とは無関係で、
// 投稿・一覧取得のときだけ BBS_API と通信します。
(function () {
  const root = document.getElementById('bbs');
  if (!root) return;
  const API = String(window.BBS_API || '').replace(/\/+$/, '');
  const $ = id => document.getElementById(id);
  const form = $('bbsForm'), nameEl = $('bbsName'), bodyEl = $('bbsBody'), hpEl = $('bbsHp');
  const sendBtn = $('bbsSend'), countEl = $('bbsCount'), msgEl = $('bbsMsg');
  const listEl = $('bbsList'), moreBtn = $('bbsMore');
  const autoWrapEl = $('bbsAutoWrap'), autoEl = $('bbsAuto'), autoStatusEl = $('bbsAutoStatus');
  const NAME_KEY = 'kamaitachi_bbs_name';
  const AUTO_MS = 60 * 1000;
  let cursor = null;
  let busy = false;
  let pending = null;
  let nextAt = 0;
  let flash = '', flashUntil = 0;

  const say = (text, isErr) => {
    msgEl.textContent = text || '';
    msgEl.className = 'bbs-msg' + (isErr ? ' err' : '');
  };

  if (!API) {
    form.hidden = true;
    moreBtn.hidden = true;
    autoWrapEl.hidden = true;
    say('掲示板はまだ設定されていません（site/bbs-config.js の BBS_API を設定してください）。', true);
    return;
  }

  try { nameEl.value = localStorage.getItem(NAME_KEY) || ''; } catch (e) { /* ignore */ }

  const fmt = t => {
    if (!t) return '';
    try {
      return new Date(t).toLocaleString('ja-JP', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit'
      });
    } catch (e) { return ''; }
  };

  const addPost = p => {
    const box = document.createElement('div');
    box.className = 'bbs-post';
    if (p.id) box.dataset.id = p.id;
    const head = document.createElement('div');
    head.className = 'bbs-head';
    const nm = document.createElement('span');
    nm.className = 'bbs-name';
    nm.textContent = p.name || '名無しさん';
    if (p.admin) box.classList.add('bbs-admin');
    const tm = document.createElement('span');
    tm.className = 'bbs-time';
    tm.textContent = fmt(p.t);
    head.append(nm);
    if (p.admin) {
      const bd = document.createElement('span');
      bd.className = 'bbs-badge';
      bd.textContent = '管理人';
      head.append(bd);
    }
    head.append(' ', tm);
    const body = document.createElement('div');
    body.className = 'bbs-body';
    body.textContent = p.body; // textContent なので HTML は解釈されない
    box.append(head, body);
    listEl.append(box);
    return box;
  };

  // mode: 'reset' (最新ページに差し替え) / 'more' (続きを追加) / 'refresh' (新着だけ先頭に追加)
  async function load(mode) {
    if (busy) {
      if (mode !== 'more' || !pending) pending = mode;
      return;
    }
    busy = true;
    try {
      const isMore = mode === 'more';
      const q = isMore && cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
      const res = await fetch(API + '/posts' + q);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const posts = data.posts || [];
      if (mode === 'reset') {
        listEl.replaceChildren();
        posts.forEach(addPost);
        cursor = data.cursor || null;
        moreBtn.hidden = !cursor;
        if (!posts.length) say('まだ書き込みがありません。', false);
        else say('', false);
      } else if (isMore) {
        posts.forEach(addPost);
        cursor = data.cursor || null;
        moreBtn.hidden = !cursor;
      } else {
        const wasEmpty = !listEl.children.length;
        const ids = new Set([...listEl.children].map(el => el.dataset.id).filter(Boolean));
        const fresh = posts.filter(p => p.id && !ids.has(p.id));
        fresh.reverse().forEach(p => listEl.prepend(addPost(p)));
        if (wasEmpty) {
          cursor = data.cursor || null;
          moreBtn.hidden = !cursor;
        }
        if (fresh.length) {
          flash = '新着 ' + fresh.length + '件';
          flashUntil = Date.now() + 4000;
        }
      }
    } catch (e) {
      if (mode === 'refresh') {
        flash = '更新できませんでした';
        flashUntil = Date.now() + 4000;
      } else {
        say('書き込みを読み込めませんでした。', true);
      }
    } finally {
      busy = false;
      if (pending) {
        const next = pending;
        pending = null;
        await load(next);
      }
    }
  }

  const arm = () => { nextAt = Date.now() + AUTO_MS; };
  function paintStatus() {
    if (!autoEl || !autoStatusEl) return;
    const sec = autoEl.checked ? Math.max(0, Math.ceil((nextAt - Date.now()) / 1000)) : -1;
    const base = sec < 0 ? '自動更新 停止中' : '次回更新まで ' + sec + '秒';
    const f = Date.now() < flashUntil ? flash : '';
    autoStatusEl.textContent = f ? f + '（' + base + '）' : base;
  }
  function tick() {
    if (autoEl.checked && Date.now() >= nextAt) {
      arm();
      load('refresh');
    }
    paintStatus();
  }

  bodyEl.addEventListener('input', () => {
    countEl.textContent = [...bodyEl.value].length + ' / ' + bodyEl.maxLength;
  });

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const body = bodyEl.value.trim();
    if (!body) { say('本文を入力してください。', true); return; }
    sendBtn.disabled = true;
    say('送信中…', false);
    try {
      const res = await fetch(API + '/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nameEl.value, body, hp: hpEl.value })
      });
      if (res.status === 429) { say('連続投稿はできません。しばらく待ってからもう一度どうぞ。', true); return; }
      if (res.status === 400) {
        const j = await res.json().catch(() => ({}));
        if (j.error === 'reserved_name') { say('その名前は使えません。', true); return; }
      }
      if (!res.ok) { say('投稿に失敗しました。', true); return; }
      // パスワード(# 以降)は保存しない
      try { localStorage.setItem(NAME_KEY, nameEl.value.split('#')[0]); } catch (e) { /* ignore */ }
      bodyEl.value = '';
      countEl.textContent = '0 / ' + bodyEl.maxLength;
      say('投稿しました。', false);
      await load('reset');
    } catch (e) {
      say('投稿に失敗しました。', true);
    } finally {
      sendBtn.disabled = false;
    }
  });

  moreBtn.addEventListener('click', () => load('more'));
  countEl.textContent = '0 / ' + bodyEl.maxLength;
  if (autoEl) {
    arm();
    autoEl.addEventListener('change', () => {
      arm();
      flash = ''; flashUntil = 0;
      paintStatus();
    });
    setInterval(tick, 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) tick();
    });
    paintStatus();
  }
  load('reset');
})();
