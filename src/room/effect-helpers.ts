import {
  BoxGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
  Sprite, SpriteMaterial, SRGBColorSpace, type Object3D,
} from 'three';
import { disposeObject } from './resources';

export function makeBook(color: string): Mesh {
  const cover = new MeshStandardMaterial({ color, roughness: 0.8 });
  const spine = new Mesh(new BoxGeometry(0.03, 0.27, 0.065), cover);
  spine.name = 'effect-book';
  const pages = new Mesh(new BoxGeometry(0.17, 0.25, 0.045), new MeshStandardMaterial({ color: '#f5ead5' }));
  pages.position.x = 0.09;
  const back = new Mesh(new BoxGeometry(0.19, 0.27, 0.012), cover);
  back.position.set(0.09, 0, -0.031);

  const hinge = new Group();
  hinge.name = 'effect-book-cover';
  const front = new Mesh(new BoxGeometry(0.19, 0.27, 0.012), cover);
  front.position.set(0.09, 0, 0.031);
  hinge.add(front);
  spine.add(pages, back, hinge);
  return spine;
}

function paintTexture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paint(ctx);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function labelTexture(text: string, background: string): CanvasTexture | null {
  return paintTexture(256, 64, (ctx) => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#f5f8ff';
    ctx.font = '600 25px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 33, 224);
  });
}

export function makePaper(): Mesh {
  const map = paintTexture(128, 160, (ctx) => {
    ctx.fillStyle = '#fff8e9';
    ctx.fillRect(0, 0, 128, 160);
    ctx.fillStyle = '#31537c';
    ctx.fillRect(16, 18, 48, 8);
    ctx.fillStyle = '#95aac0';
    for (let y = 42; y < 143; y += 15) ctx.fillRect(16, y, y === 132 ? 62 : 95, 4);
  });
  const paper = new Mesh(new PlaneGeometry(0.23, 0.31), new MeshStandardMaterial({
    map, color: map ? '#ffffff' : '#fff8e9', roughness: 0.92, side: DoubleSide,
  }));
  paper.name = 'effect-paper';
  return paper;
}

export function makeTagSprite(text: string): Sprite {
  const map = labelTexture(text, '#24446a');
  const tag = new Sprite(new SpriteMaterial({ map, color: map ? '#ffffff' : '#24446a' }));
  tag.name = text;
  tag.scale.set(0.46, 0.115, 1);
  return tag;
}

export function makeSign(text: string): Mesh {
  const map = labelTexture(text, '#1b354f');
  const sign = new Mesh(new PlaneGeometry(0.72, 0.18), new MeshBasicMaterial({
    map, color: map ? '#ffffff' : '#1b354f', side: DoubleSide,
  }));
  sign.name = 'effect-sign';
  return sign;
}

export function disposeHelper(object: Object3D): void {
  object.removeFromParent();
  disposeObject(object);
}
