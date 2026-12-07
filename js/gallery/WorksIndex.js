import { categoryOf, sortedWorks } from './main.js';
import { thumbnailUrl } from './textures.js';

/**
 * Portfolio の作品一覧（2D）
 *  - 既存のマークアップ（.portfolio-item / .media-container / h3 / .video-wrapper）と
 *    css/styles.css のデザインをそのまま使用
 *  - works.js から自動生成（作品の追加・変更でHTMLを編集する必要はありません）
 *  - iframe を最初から読み込む代わりにサムネイルを表示し、クリックで同じプレイヤーを開く
 *    （WebGL非対応端末でもここから鑑賞できます）
 */
export function renderWorksIndex(container, onSelect) {
  if (!container) return;
  const works = sortedWorks().filter((w) => w.youtubeId); // 画像の作品は3Dギャラリーのみ
  // JavaScript が動かない環境向けの元の iframe 一覧（<noscript>）は残す
  container.querySelectorAll(':scope > :not(noscript)').forEach((el) => el.remove());

  // scripts/script.js と同じフェードイン（読み込み順に左右されないよう自前でも監視）
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.style.opacity = 1;
        e.target.style.transform = 'translateY(0)';
        e.target.classList.add('fade-in-visible');
        io.unobserve(e.target);
      });
    })
    : null;

  works.forEach((work) => {
    const cat = categoryOf(work);
    const label = work.subtitle ? `${work.title} ${work.subtitle}` : work.title;

    const item = document.createElement('div');
    item.className = 'portfolio-item fade-in ig-card';
    item.dataset.workId = work.id;

    const box = document.createElement('div');
    box.className = 'media-container';

    const h3 = document.createElement('h3');
    h3.textContent = label;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'video-wrapper ig-card__media';
    btn.setAttribute('aria-label', `${label} を再生`);

    const img = document.createElement('img');
    img.className = 'ig-card__img' + (work.thumbnail ? '' : ' is-youtube');
    img.src = thumbnailUrl(work);
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => item.classList.add('is-noimage'), { once: true });

    const noimg = document.createElement('span');
    noimg.className = 'ig-card__noimage';
    noimg.textContent = work.title;

    const catEl = document.createElement('span');
    catEl.className = 'ig-card__cat';
    catEl.textContent = cat.label;

    const play = document.createElement('span');
    play.className = 'ig-card__play';
    play.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';

    btn.append(img, noimg, catEl, play);
    btn.addEventListener('click', () => onSelect(work));
    box.append(h3, btn);
    item.appendChild(box);
    container.appendChild(item);
    if (io) io.observe(item);
  });
}
