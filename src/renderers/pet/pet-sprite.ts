import { AnimatedSprite, Assets, Rectangle, Texture, type Application, type Graphics } from "pixi.js";

const FRAME_COUNT = 4;

interface SpriteOptions {
  assetUrl: string;
  fallback(): Graphics;
  maxHeight: number;
  maxWidth: number;
  x: number;
  y: number;
}

export class PetSprite {
  display: AnimatedSprite | Graphics | null = null;

  constructor(private readonly pixi: Application, private readonly options: SpriteOptions) {}

  async load(): Promise<void> {
    const { assetUrl, fallback, maxHeight, maxWidth, x, y } = this.options;
    try {
      const sheet = await Assets.load<Texture>(assetUrl);
      const frameWidth = sheet.width / FRAME_COUNT;
      const frames = Array.from({ length: FRAME_COUNT }, (_, index) => new Texture({
        source: sheet.source,
        frame: new Rectangle(index * frameWidth, 0, frameWidth, sheet.height),
      }));
      const sprite = new AnimatedSprite(frames);
      sprite.anchor.set(0.5, 1);
      sprite.animationSpeed = 6 / 60;
      sprite.scale.set(Math.min(maxWidth / frameWidth, maxHeight / sheet.height));
      sprite.position.set(x, y);
      this.pixi.stage.addChild(sprite);
      this.display = sprite;
      sprite.play();
    } catch (error) {
      const graphic = fallback();
      graphic.position.set(x, y);
      this.pixi.stage.addChild(graphic);
      this.display = graphic;
      throw error;
    }
  }

  setReducedMotion(reducedMotion: boolean): void {
    if (!(this.display instanceof AnimatedSprite)) return;
    if (reducedMotion) this.display.gotoAndStop(0);
    else this.display.play();
  }
}
