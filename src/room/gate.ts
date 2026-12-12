export interface Env {
  hasWebGL: boolean;
  saveData: boolean;
  reducedData: boolean;
  softwareRenderer?: true;
}

export function isSoftwareRenderer(name: string | null | undefined): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name ?? '');
}

export function decideMode(env: Env): 'three' | 'list' {
  return env.hasWebGL && !env.saveData && !env.reducedData ? 'three' : 'list';
}

export function detectEnv(win: Window = window): Env {
  const nav = win.navigator as Navigator & { connection?: { saveData?: boolean } };
  let hasWebGL = false;
  let softwareRenderer = false;
  try {
    const canvas = win.document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    hasWebGL = Boolean(gl);
    if (gl) {
      // Kiểm tra trước khi tạo context thật vì trình duyệt cố định antialias lúc tạo.
      try {
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        if (debug) {
          const name: unknown = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
          softwareRenderer = typeof name === 'string' && isSoftwareRenderer(name);
        }
      } finally {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }
  } catch {
    // Tiếp tục dùng danh sách nếu trình duyệt chặn việc tạo ngữ cảnh WebGL.
  }

  return {
    hasWebGL,
    saveData: nav.connection?.saveData === true,
    reducedData: win.matchMedia?.('(prefers-reduced-data: reduce)').matches === true,
    ...(softwareRenderer ? { softwareRenderer: true as const } : {}),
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

export function renderPolicy(hw: Parameters<typeof qualityProfile>[0], softwareRenderer: boolean) {
  if (softwareRenderer) return { pixelRatioMax: 1, shadows: false, antialias: false, onDemand: true };
  const quality = qualityProfile(hw);
  return { ...quality, antialias: quality.shadows, onDemand: false };
}
