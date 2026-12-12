import type { PanelContent } from './types';

export async function mountRoom(_root: HTMLElement, _content: Record<string, PanelContent>): Promise<{ dispose(): void }> {
  // Task 4 thay điểm nạp này bằng cảnh 3D; lỗi hiện tại chuyển trang về danh sách.
  throw new Error('The 3D room is not available yet.');
}
