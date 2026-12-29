import "cm-chessboard/assets/chessboard.css";
import "cm-chessboard/assets/extensions/arrows/arrows.css";
import "cm-chessboard/assets/extensions/markers/markers.css";
import "cm-chessboard/assets/extensions/promotion-dialog/promotion-dialog.css";
import { Chess } from "chess.js";
import { Chessboard, INPUT_EVENT_TYPE } from "cm-chessboard/src/Chessboard.js";
import { ARROW_TYPE, Arrows } from "cm-chessboard/src/extensions/arrows/Arrows.js";
import { MARKER_TYPE, Markers } from "cm-chessboard/src/extensions/markers/Markers.js";
import { PromotionDialog } from "cm-chessboard/src/extensions/promotion-dialog/PromotionDialog.js";
import { useEffect, useRef } from "preact/hooks";
import type { Color } from "../shared/score.js";

export interface BoardArrow {
  uci: string;
  kind: keyof typeof ARROW_TYPE;
}

interface BoardProps {
  fen: string;
  orientation: Color;
  lastMove?: string | null;
  arrows?: BoardArrow[];
  /** Enables moving the side to move; called with a legal UCI move. */
  onMove?: ((uci: string) => void) | undefined;
}

export function Board({ fen, orientation, lastMove = null, arrows = [], onMove }: BoardProps) {
  const container = useRef<HTMLDivElement>(null);
  const board = useRef<Chessboard | null>(null);
  const moveHandler = useRef(onMove);
  moveHandler.current = onMove;

  useEffect(() => {
    if (!container.current) return;
    const instance = new Chessboard(container.current, {
      position: fen,
      orientation,
      assetsUrl: "/board-assets/",
      style: { cssClass: "wood", animationDuration: 180, pieces: { file: "pieces/standard.svg" } },
      extensions: [{ class: Markers, props: { autoMarkers: null } }, { class: Arrows }, { class: PromotionDialog }],
    });
    board.current = instance;
    return () => {
      board.current = null;
      instance.destroy();
    };
    // The board is created once; the effects below keep it up to date.
  }, []);

  useEffect(() => void board.current?.setPosition(fen, true), [fen]);
  useEffect(() => void board.current?.setOrientation(orientation), [orientation]);

  const arrowKey = arrows.map((arrow) => arrow.kind + arrow.uci).join();
  useEffect(() => {
    const instance = board.current;
    if (!instance) return;
    instance.removeMarkers();
    if (lastMove) {
      instance.addMarker(MARKER_TYPE.square, lastMove.slice(0, 2));
      instance.addMarker(MARKER_TYPE.square, lastMove.slice(2, 4));
    }
    instance.removeArrows();
    for (const { uci, kind } of arrows) instance.addArrow(ARROW_TYPE[kind], uci.slice(0, 2), uci.slice(2, 4));
  }, [lastMove, arrowKey]);

  const canMove = onMove !== undefined;
  useEffect(() => {
    const instance = board.current;
    if (!instance || !canMove) return;
    const chess = new Chess(fen);
    const color = chess.turn();
    instance.enableMoveInput((event) => {
      if (event.type === INPUT_EVENT_TYPE.moveInputStarted) return true;
      if (event.type !== INPUT_EVENT_TYPE.validateMoveInput) return undefined;
      const legal = chess
        .moves({ verbose: true })
        .filter((move) => move.from === event.squareFrom && move.to === event.squareTo);
      const [first] = legal;
      if (!first) return false;
      if (first.promotion) {
        instance.showPromotionDialog(event.squareTo, color, (choice) => {
          const piece = choice.piece?.charAt(1);
          if (piece) moveHandler.current?.(`${event.squareFrom}${event.squareTo}${piece}`);
          else void instance.setPosition(fen);
        });
      } else {
        moveHandler.current?.(first.lan);
      }
      return true;
    }, color);
    return () => {
      // When the page closes, the board was already destroyed by the effect above.
      if (board.current === instance) instance.disableMoveInput();
    };
  }, [fen, canMove]);

  return <div class="board" ref={container} />;
}
