import { expect, it } from 'vitest';
import { serializeRoomData } from '../../src/room/serialize';
import type { PanelContent } from '../../src/room/types';

it('escapes script markup and both Unicode separators while preserving the room data', () => {
  const content: Record<string, PanelContent> = {
    duck: {
      id: 'duck', title: 'Duckcy', paragraphs: ['</script><!--\u2028\u2029'], links: [],
      twoDHref: '/', twoDLabel: 'Xem bản 2D',
    },
  };
  const output = serializeRoomData(content);
  expect(output).not.toMatch(/[<\u2028\u2029]/u);
  expect(JSON.parse(output)).toEqual(content);
});
