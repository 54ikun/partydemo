export interface MobileOrientationEnvironment {
  document: {
    documentElement: { requestFullscreen?: () => Promise<void> };
    readonly fullscreenElement: unknown;
    exitFullscreen?: () => Promise<void>;
  };
  orientation?: { lock?: (orientation: 'landscape') => Promise<void> };
  isSecureContext: boolean;
}

export function browserOrientationEnvironment(): MobileOrientationEnvironment {
  return {
    document,
    orientation: screen.orientation as MobileOrientationEnvironment['orientation'],
    isSecureContext: window.isSecureContext,
  };
}

const fallback = '可继续竖屏游戏。请关闭系统方向锁定（锁屏旋转），再转动手机；也可尝试系统浏览器。网页不能保证强制横屏。';

export async function tryMobileLandscape(
  environment: MobileOrientationEnvironment,
  isDisposed: () => boolean = () => false,
): Promise<string> {
  if (isDisposed()) return '';
  const { document: doc, orientation } = environment;
  let fullscreen = '当前浏览器不支持网页全屏（如部分 iOS 浏览器）。';
  try {
    if (!doc.fullscreenElement && doc.documentElement.requestFullscreen) {
      await doc.documentElement.requestFullscreen();
    }
    if (doc.fullscreenElement) fullscreen = '已进入全屏。';
    else if (doc.documentElement.requestFullscreen) fullscreen = '未进入全屏，可能被浏览器或系统限制。';
  } catch {
    fullscreen = '全屏请求被拒绝，可能受浏览器权限或系统限制。';
  }
  if (isDisposed()) return '';
  let landscape = '当前浏览器不支持方向锁定（如部分 iOS 浏览器）。';
  try {
    if (orientation?.lock) {
      await orientation.lock('landscape');
      landscape = '浏览器已接受横屏锁定请求；实际方向请以屏幕显示为准。';
    }
  } catch {
    landscape = '横屏锁定未成功，可能受系统方向锁定、浏览器支持或全屏权限限制。';
  }
  if (isDisposed()) return '';
  const security = environment.isSecureContext ? '' : '当前为 HTTP 等非安全环境，相关能力可能受限；可尝试 HTTPS。';
  return `${fullscreen}${landscape}${security}${fallback}`;
}

export async function tryExitFullscreen(
  environment: MobileOrientationEnvironment,
  isDisposed: () => boolean = () => false,
): Promise<string> {
  if (isDisposed()) return '';
  const doc = environment.document;
  try {
    if (!doc.fullscreenElement) return '当前未处于全屏。';
    if (!doc.exitFullscreen) return '当前浏览器不支持网页退出全屏，请使用系统返回或浏览器的退出全屏操作。';
    await doc.exitFullscreen();
    if (isDisposed()) return '';
    return doc.fullscreenElement ? '尚未退出全屏，请使用系统返回或浏览器的退出全屏操作。' : '已退出全屏。';
  } catch {
    return isDisposed() ? '' : '退出全屏未成功，请使用系统返回或浏览器的退出全屏操作。';
  }
}
