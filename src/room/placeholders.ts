import {
  BoxGeometry, type BufferGeometry, Color, ConeGeometry, CylinderGeometry, Group, Mesh,
  MeshStandardMaterial, SphereGeometry,
} from 'three';
import type { RoomObjectDef } from './types';

export const WINDOW_PANE_NAME = 'room-window-pane';

export function makePlaceholder(def: RoomObjectDef): Group {
  const [width, height, depth] = def.size;
  const group = new Group();
  group.name = def.id;
  group.userData.roomId = def.id;

  const color = new Color(def.placeholder.color);
  const base = new MeshStandardMaterial({ color, roughness: 0.82 });
  const add = (geometry: BufferGeometry, y: number, x = 0, z = 0, material = base) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = group.userData;
    group.add(mesh);
    return mesh;
  };

  if (def.id === 'theme-lamp') {
    const opening = new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.65 });
    add(new BoxGeometry(width, height * 0.14, depth), height * 0.07);
    add(new BoxGeometry(width * 0.17, height * 0.39, depth * 0.17), height * 0.32);
    for (const side of [-1, 1]) {
      add(new BoxGeometry(width, height * 0.05, depth * 0.18), height * (0.74 + side * 0.235));
      add(new BoxGeometry(width * 0.09, height * 0.42, depth * 0.18), height * 0.74, side * width * 0.455);
    }
    const pane = add(new BoxGeometry(width * 0.82, height * 0.42, depth * 0.09), height * 0.74, 0, 0, opening);
    pane.name = WINDOW_PANE_NAME;
    return group;
  }

  switch (def.placeholder.shape) {
    case 'box':
      add(new BoxGeometry(width, height, depth), height / 2);
      break;
    case 'cylinder':
      add(new CylinderGeometry(0.5, 0.5, height, 12).scale(width, 1, depth), height / 2);
      break;
    case 'cone':
      add(new ConeGeometry(0.5, height, 12).scale(width, 1, depth), height / 2);
      break;
    case 'sphere':
      add(new SphereGeometry(0.5, 12, 8).scale(width, height, depth), height / 2);
      break;
    case 'tower': {
      const top = new MeshStandardMaterial({ color: color.clone().lerp(new Color('#ffffff'), 0.18) });
      add(new BoxGeometry(width, height * 0.17, depth), height * 0.085);
      add(new BoxGeometry(width * 0.78, height * 0.62, depth * 0.8), height * 0.48);
      add(new BoxGeometry(width * 0.9, height * 0.22, depth * 0.87), height * 0.89, 0, 0, top);
      break;
    }
    case 'duck': {
      const bill = new MeshStandardMaterial({ color: '#f78a33' });
      const eyes = new MeshStandardMaterial({ color: '#151721' });
      add(new SphereGeometry(0.5, 12, 8).scale(width, height * 0.64, depth * 0.8), height * 0.32, 0, -depth * 0.1);
      add(new SphereGeometry(0.5, 12, 8).scale(width * 0.53, height * 0.46, depth * 0.54), height * 0.77, 0, depth * 0.17);
      add(new SphereGeometry(0.5, 12, 8).scale(width * 0.39, height * 0.13, depth * 0.22), height * 0.69, 0, depth * 0.39, bill);
      for (const side of [-1, 1]) {
        const eye = new SphereGeometry(0.5, 8, 6).scale(width * 0.06, height * 0.065, depth * 0.065);
        add(eye, height * 0.82, side * width * 0.13, depth * 0.39, eyes);
      }
      break;
    }
  }
  return group;
}
