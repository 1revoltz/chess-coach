// Only the parts of cm-chessboard this app uses; the package ships no types.
declare module "cm-chessboard/src/Chessboard.js" {
  export interface MoveInputEvent {
    type: string;
    squareFrom: string;
    squareTo: string;
    chessboard: Chessboard;
  }
  export interface MarkerType { class: string; slice: string }
  export interface ArrowType { class: string }
  export const INPUT_EVENT_TYPE: { moveInputStarted: string; validateMoveInput: string };
  export class Chessboard {
    constructor(context: HTMLElement, props: Record<string, unknown>);
    setPosition(fen: string, animated?: boolean): Promise<void>;
    setOrientation(color: "w" | "b", animated?: boolean): Promise<void>;
    enableMoveInput(handler: (event: MoveInputEvent) => boolean | undefined, color?: "w" | "b"): void;
    disableMoveInput(): void;
    isMoveInputEnabled(): boolean;
    destroy(): void;
    addMarker(type: MarkerType, square: string): void;
    removeMarkers(type?: MarkerType, square?: string): void;
    addArrow(type: ArrowType, from: string, to: string): void;
    removeArrows(): void;
    showPromotionDialog(
      square: string,
      color: "w" | "b",
      callback: (event: { type: string; piece?: string }) => void,
    ): void;
  }
}
declare module "cm-chessboard/src/extensions/markers/Markers.js" {
  import type { MarkerType } from "cm-chessboard/src/Chessboard.js";
  export const MARKER_TYPE: Record<"square" | "frame" | "dot" | "bevel", MarkerType>;
  export const Markers: unknown;
}
declare module "cm-chessboard/src/extensions/arrows/Arrows.js" {
  import type { ArrowType } from "cm-chessboard/src/Chessboard.js";
  export const ARROW_TYPE: Record<"success" | "danger" | "info", ArrowType>;
  export const Arrows: unknown;
}
declare module "cm-chessboard/src/extensions/promotion-dialog/PromotionDialog.js" {
  export const PromotionDialog: unknown;
}
