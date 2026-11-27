/** Paint <video> current frames onto a screenshot canvas. SVG foreignObject cannot rasterize video. */

const HAVE_CURRENT_DATA = 2;

function messageOf(error) {
  try { return error?.message || String(error); } catch { return '[unreadable error]'; }
}

function queryVideos(root) {
  if (!root) return [];
  const nested = typeof root.querySelectorAll === 'function' ? [...root.querySelectorAll('video')] : [];
  return root.tagName === 'VIDEO' ? [root, ...nested] : nested;
}

/**
 * VIDEO 不当 DOM 快照根（foreignObject 拷不走当前帧，空壳会盖住 paint 结果）。
 * 除 UI roots 外还扫 canvas 父节点和 document.body，才能画到与 canvas 平级的 overlay。
 */
export function collectPaintVideos(canvas, roots) {
  const seen = new Set();
  const videos = [];
  const add = (root) => {
    for (const video of queryVideos(root)) {
      if (seen.has(video)) continue;
      seen.add(video);
      videos.push(video);
    }
  };
  for (const root of roots) add(root);
  add(canvas?.parentElement);
  add(canvas?.ownerDocument?.body);
  return videos;
}

/**
 * Map object-fit into a drawImage source crop and dest offset inside the element box.
 * Dest sizes are the element's box in destination pixels; source sizes are videoWidth/Height.
 */
export function objectFitDrawRect(videoWidth, videoHeight, destWidth, destHeight, objectFit = 'contain') {
  const vw = videoWidth;
  const vh = videoHeight;
  const dw = destWidth;
  const dh = destHeight;
  if (!(vw > 0 && vh > 0 && dw > 0 && dh > 0)) return null;
  const fit = objectFit || 'contain';
  if (fit === 'fill') return { sx: 0, sy: 0, sw: vw, sh: vh, dx: 0, dy: 0, dw, dh };
  if (fit === 'none' || (fit === 'scale-down' && vw <= dw && vh <= dh)) {
    const sw = Math.min(vw, dw);
    const sh = Math.min(vh, dh);
    return {
      sx: vw > dw ? (vw - dw) / 2 : 0,
      sy: vh > dh ? (vh - dh) / 2 : 0,
      sw, sh,
      dx: vw > dw ? 0 : (dw - vw) / 2,
      dy: vh > dh ? 0 : (dh - vh) / 2,
      dw: sw, dh: sh,
    };
  }
  const videoRatio = vw / vh;
  const destRatio = dw / dh;
  if (fit === 'cover') {
    if (videoRatio > destRatio) {
      const sw = vh * destRatio;
      return { sx: (vw - sw) / 2, sy: 0, sw, sh: vh, dx: 0, dy: 0, dw, dh };
    }
    const sh = vw / destRatio;
    return { sx: 0, sy: (vh - sh) / 2, sw: vw, sh, dx: 0, dy: 0, dw, dh };
  }
  if (videoRatio > destRatio) {
    const usedH = dw / videoRatio;
    return { sx: 0, sy: 0, sw: vw, sh: vh, dx: 0, dy: (dh - usedH) / 2, dw, dh: usedH };
  }
  const usedW = dh * videoRatio;
  return { sx: 0, sy: 0, sw: vw, sh: vh, dx: (dw - usedW) / 2, dy: 0, dw: usedW, dh };
}

export function unionCaptureRect(canvasRect, roots) {
  let left = canvasRect.left;
  let top = canvasRect.top;
  let right = canvasRect.left + (canvasRect.width || 0);
  let bottom = canvasRect.top + (canvasRect.height || 0);
  for (const root of roots) {
    if (typeof root.getBoundingClientRect !== 'function') continue;
    const rect = root.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.left + rect.width);
    bottom = Math.max(bottom, rect.top + rect.height);
  }
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function paintOneVideo(context, video, canvasRect, scaleX, scaleY, win, notes) {
  if (video.hasAttribute?.('data-game-runtime-ignore')) return;
  const style = win.getComputedStyle(video);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return;
  if (video.readyState < HAVE_CURRENT_DATA) {
    notes.push('video overlay omitted: no current frame');
    return;
  }
  const rect = video.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const boxX = (rect.left - canvasRect.left) * scaleX;
  const boxY = (rect.top - canvasRect.top) * scaleY;
  const boxW = rect.width * scaleX;
  const boxH = rect.height * scaleY;
  const fit = objectFitDrawRect(video.videoWidth, video.videoHeight, boxW, boxH, style.objectFit);
  if (!fit) {
    notes.push('video overlay omitted: no current frame');
    return;
  }
  try {
    context.drawImage(video, fit.sx, fit.sy, fit.sw, fit.sh, boxX + fit.dx, boxY + fit.dy, fit.dw, fit.dh);
  } catch (error) {
    notes.push(`video overlay omitted: ${messageOf(error)}`);
  }
}

/** Draw every visible video under `roots` or beside the canvas onto `copy`. Failures are notes; they must not fail the screenshot. */
export function paintVideos(copy, canvas, roots, win, notes) {
  const videos = collectPaintVideos(canvas, roots);
  const frame = unionCaptureRect(canvas.getBoundingClientRect(), [...roots, ...videos]);
  const scaleX = copy.width / (frame.width || copy.width);
  const scaleY = copy.height / (frame.height || copy.height);
  const context = copy.getContext('2d');
  if (!context) return;
  for (const video of videos) {
    paintOneVideo(context, video, frame, scaleX, scaleY, win, notes);
  }
}

function queryCanvases(root) {
  if (!root) return [];
  const nested = typeof root.querySelectorAll === 'function' ? [...root.querySelectorAll('canvas')] : [];
  return root.tagName === 'CANVAS' ? [root, ...nested] : nested;
}

/**
 * CANVAS 不当 DOM 快照根（foreignObject 拷不走像素）。跳过 connectPreview 底图。
 * 除 UI roots 外还扫父节点和 body，才能画到与底图平级的 overlay。
 */
export function collectPaintCanvases(canvas, roots) {
  const seen = new Set();
  const canvases = [];
  const add = (root) => {
    for (const node of queryCanvases(root)) {
      if (node === canvas || seen.has(node)) continue;
      seen.add(node);
      canvases.push(node);
    }
  };
  for (const root of roots) add(root);
  add(canvas?.parentElement);
  add(canvas?.ownerDocument?.body);
  return canvases;
}

function paintOneCanvas(context, node, canvasRect, scaleX, scaleY, win, notes) {
  if (node.hasAttribute?.('data-game-runtime-ignore')) return false;
  const style = win.getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;
  const sw = node.width || 0;
  const sh = node.height || 0;
  if (!(sw > 0 && sh > 0)) {
    notes.push('canvas overlay omitted: empty bitmap');
    return false;
  }
  const boxX = (rect.left - canvasRect.left) * scaleX;
  const boxY = (rect.top - canvasRect.top) * scaleY;
  const boxW = rect.width * scaleX;
  const boxH = rect.height * scaleY;
  const fit = objectFitDrawRect(sw, sh, boxW, boxH, style.objectFit || 'fill');
  if (!fit) {
    notes.push('canvas overlay omitted: empty bitmap');
    return false;
  }
  try {
    context.drawImage(node, fit.sx, fit.sy, fit.sw, fit.sh, boxX + fit.dx, boxY + fit.dy, fit.dw, fit.dh);
    return true;
  } catch (error) {
    notes.push(`canvas overlay omitted: ${messageOf(error)}`);
    return false;
  }
}

/**
 * Draw every visible extra canvas under `roots` or beside the preview canvas onto `copy`.
 * Positioning uses the same union as the screenshot canvas (roots + videos), otherwise scale drifts.
 */
export function paintCanvases(copy, canvas, roots, win, notes) {
  const overlays = collectPaintCanvases(canvas, roots);
  const videos = collectPaintVideos(canvas, roots);
  const frame = unionCaptureRect(canvas.getBoundingClientRect(), [...roots, ...videos]);
  const scaleX = copy.width / (frame.width || copy.width);
  const scaleY = copy.height / (frame.height || copy.height);
  const context = copy.getContext('2d');
  if (!context) return 0;
  let painted = 0;
  for (const node of overlays) {
    if (paintOneCanvas(context, node, frame, scaleX, scaleY, win, notes)) painted += 1;
  }
  return painted;
}

/**
 * foreignObject 合成后再画额外 canvas：同层 CSS 底图仍在克隆里，先画会被盖住。
 * 有实际绘制才重编码，避免无 overlay 时多一次 toDataURL。
 */
export function finishCanvasOverlays(copy, canvas, roots, win, notes, composite) {
  let painted = 0;
  try {
    painted = paintCanvases(copy, canvas, roots, win, notes);
  } catch (error) {
    notes.push(`canvas overlay omitted: ${messageOf(error)}`);
  }
  if (!painted) return composite;
  try {
    const data = copy.toDataURL('image/png');
    if (data.startsWith('data:image/')) return { ...composite, data };
  } catch (error) {
    notes.push(`canvas overlay omitted: ${messageOf(error)}`);
  }
  return composite;
}
