export interface Env {
  hasWebGL: boolean;
  saveData: boolean;
  reducedData: boolean;
}

export function decideMode(env: Env): 'three' | 'list' {
  return env.hasWebGL && !env.saveData && !env.reducedData ? 'three' : 'list';
}

export function detectEnv(win: Window = window): Env {
  const navigator = win.navigator as Navigator & { connection?: { saveData?: boolean } };
  let hasWebGL = false;
  try {
    const canvas = win.document.createElement('canvas');
    hasWebGL = Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    // Tiếp tục dùng danh sách nếu trình duyệt chặn việc tạo ngữ cảnh WebGL.
  }

  return {
    hasWebGL,
    saveData: navigator.connection?.saveData === true,
    reducedData: win.matchMedia?.('(prefers-reduced-data: reduce)').matches === true,
  };
}

export interface Quality {
  pixelRatioMax: number;
  shadows: boolean;
}

export function qualityProfile(hw: { hardwareConcurrency?: number; deviceMemory?: number }): Quality {
  const lowEnd = (hw.hardwareConcurrency ?? Infinity) <= 4 || (hw.deviceMemory ?? Infinity) <= 4;
  return lowEnd ? { pixelRatioMax: 1.5, shadows: false } : { pixelRatioMax: 2, shadows: true };
}
