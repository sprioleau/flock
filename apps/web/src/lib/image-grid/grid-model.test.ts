import { describe, expect, it } from "vitest";
import {
  GRID_IMAGE_ASSET_PREFIX,
  isGridImageAssetName,
  buildGridFromPreset,
  canMergeCell,
  canSplitCell,
  findPresetById,
  flipGridHorizontal,
  flipGridVertical,
  GRID_PRESETS,
  listGridImages,
  matchGridPreset,
  mergeCell,
  moveBoundary,
  randomizeLayout,
  rememberGridImages,
  randomShares,
  resizeCells,
  rotateGridClockwise,
  shuffleGrid,
  SHUFFLE_MAX_SHARE,
  SHUFFLE_MIN_SHARE,
  splitCell,
  swapCellImages,
  type GridImage,
  type ImageGrid,
} from "./grid-model";

const photo = (name: string): GridImage => ({ url: `https://example.com/${name}.jpg`, alt: name });

/*
  A seeded random source (mulberry32) so shuffles are repeatable.
*/
function seeded(seed: number) {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/*
  The user's example: column one split 50/50, column two split 20/80.
*/
function exampleGrid(): ImageGrid {
  return {
    orientation: "columns",
    tracks: [
      {
        id: "t1",
        size: 0.5,
        cells: [
          { id: "a", size: 0.5, image: photo("a") },
          { id: "b", size: 0.5, image: photo("b") },
        ],
      },
      {
        id: "t2",
        size: 0.5,
        cells: [
          { id: "c", size: 0.2, image: photo("c") },
          { id: "d", size: 0.8, image: photo("d") },
        ],
      },
    ],
  };
}

const shape = (grid: ImageGrid) => ({
  orientation: grid.orientation,
  tracks: grid.tracks.map((track) => ({
    size: Number(track.size.toFixed(3)),
    cells: track.cells.map((cell) => [Number(cell.size.toFixed(3)), cell.image?.alt ?? null]),
  })),
});

describe("presets", () => {
  it("every preset's tracks and cells add up to 1", () => {
    for (const preset of GRID_PRESETS) {
      const trackTotal = preset.tracks.reduce((sum, track) => sum + track.size, 0);
      expect(trackTotal).toBeCloseTo(1, 6);
      for (const track of preset.tracks) {
        expect(track.cells.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1, 6);
        expect(track.cells.length).toBeLessThanOrEqual(3);
      }
    }
  });

  it("switching layout keeps the photos in reading order and drops the extras", () => {
    const grid = buildGridFromPreset(findPresetById("pair")!, [photo("a"), null, photo("b"), photo("c")]);
    expect(listGridImages(grid).map((image) => image?.alt)).toEqual(["a", "b"]);
  });

  it("recognises a grid that still matches its preset and forgets it once resized", () => {
    const grid = buildGridFromPreset(findPresetById("lead-two")!);
    expect(matchGridPreset(grid)?.id).toBe("lead-two");
    const resized = resizeCells({ grid, trackIndex: 1, boundaryIndex: 0, delta: 0.1, minShare: 0.1 });
    expect(matchGridPreset(resized)).toBeNull();
  });
});

describe("split and merge", () => {
  it("splits a cell exactly in half, up to three per column", () => {
    let grid = buildGridFromPreset(findPresetById("pair")!, [photo("a"), photo("b")]);
    grid = splitCell({ grid, address: { trackIndex: 0, cellIndex: 0 } });
    expect(shape(grid).tracks[0]!.cells).toEqual([
      [0.5, "a"],
      [0.5, null],
    ]);
    grid = splitCell({ grid, address: { trackIndex: 0, cellIndex: 1 } });
    expect(shape(grid).tracks[0]!.cells.map((cell) => cell[0])).toEqual([0.5, 0.25, 0.25]);
    expect(canSplitCell(grid, { trackIndex: 0, cellIndex: 0 })).toBe(false);
    const unchanged = splitCell({ grid, address: { trackIndex: 0, cellIndex: 0 } });
    expect(unchanged).toBe(grid);
  });

  it("merges with the next cell, or the previous one when last, keeping its own photo", () => {
    const grid = exampleGrid();
    expect(shape(mergeCell(grid, { trackIndex: 1, cellIndex: 0 })).tracks[1]!.cells).toEqual([[1, "c"]]);
    expect(shape(mergeCell(grid, { trackIndex: 1, cellIndex: 1 })).tracks[1]!.cells).toEqual([[1, "d"]]);
  });

  it("will not merge a cell that is alone in its column", () => {
    const grid = buildGridFromPreset(findPresetById("pair")!);
    expect(canMergeCell(grid, { trackIndex: 0, cellIndex: 0 })).toBe(false);
    expect(mergeCell(grid, { trackIndex: 0, cellIndex: 0 })).toBe(grid);
  });
});

describe("swap", () => {
  it("moves photos between cells but never their sizes", () => {
    const swapped = swapCellImages({ grid: exampleGrid(), from: { trackIndex: 0, cellIndex: 0 }, to: { trackIndex: 1, cellIndex: 1 } });
    expect(shape(swapped).tracks).toEqual([
      { size: 0.5, cells: [[0.5, "d"], [0.5, "b"]] },
      { size: 0.5, cells: [[0.2, "c"], [0.8, "a"]] },
    ]);
  });
});

describe("rotate and flip", () => {
  it("rotates the user's 50/50 and 20/80 columns into a 50/50 row over an 80/20 row", () => {
    const rotated = rotateGridClockwise(exampleGrid());
    expect(shape(rotated)).toEqual({
      orientation: "rows",
      tracks: [
        { size: 0.5, cells: [[0.5, "b"], [0.5, "a"]] },
        { size: 0.5, cells: [[0.8, "d"], [0.2, "c"]] },
      ],
    });
  });

  it("four quarter turns give back the grid", () => {
    const grid = exampleGrid();
    let turned = grid;
    for (let turn = 0; turn < 4; turn++) {
      turned = rotateGridClockwise(turned);
    }
    expect(shape(turned)).toEqual(shape(grid));
  });

  it("flips left to right and top to bottom, and each flip undoes itself", () => {
    const grid = exampleGrid();
    expect(shape(flipGridHorizontal(grid)).tracks.map((track) => track.cells.map((cell) => cell[1]))).toEqual([
      ["c", "d"],
      ["a", "b"],
    ]);
    expect(shape(flipGridVertical(grid)).tracks.map((track) => track.cells.map((cell) => cell[1]))).toEqual([
      ["b", "a"],
      ["d", "c"],
    ]);
    expect(shape(flipGridHorizontal(flipGridHorizontal(grid)))).toEqual(shape(grid));
    const rows = rotateGridClockwise(grid);
    expect(shape(flipGridVertical(flipGridVertical(rows)))).toEqual(shape(rows));
  });
});

describe("resizing", () => {
  it("trades size only with the neighbour and respects the minimum", () => {
    expect(moveBoundary({ sizes: [0.5, 0.3, 0.2], index: 0, delta: 0.1, minShare: 0.1 }).map((n) => Number(n.toFixed(3)))).toEqual([0.6, 0.2, 0.2]);
    expect(moveBoundary({ sizes: [0.5, 0.5], index: 0, delta: 0.9, minShare: 0.15 }).map((n) => Number(n.toFixed(3)))).toEqual([0.85, 0.15]);
    expect(moveBoundary({ sizes: [0.5, 0.5], index: 0, delta: -0.9, minShare: 0.15 }).map((n) => Number(n.toFixed(3)))).toEqual([0.15, 0.85]);
  });

  it("ignores a boundary that does not exist", () => {
    expect(moveBoundary({ sizes: [1], index: 0, delta: 0.2, minShare: 0.1 })).toEqual([1]);
  });
});

describe("shuffle", () => {
  it("keeps every share between 20% and 80%, on 5% steps, adding up to 1", () => {
    const random = seeded(7);
    for (let count = 1; count <= 4; count++) {
      for (let run = 0; run < 200; run++) {
        const shares = randomShares(count, random);
        expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 9);
        for (const share of shares) {
          if (count > 1) {
            expect(share).toBeGreaterThanOrEqual(SHUFFLE_MIN_SHARE - 1e-9);
            expect(share).toBeLessThanOrEqual(SHUFFLE_MAX_SHARE + 1e-9);
          }
          expect(Math.abs(share * 20 - Math.round(share * 20))).toBeLessThan(1e-9);
        }
      }
    }
  });

  it("changes proportions but keeps structure and photos", () => {
    const grid = exampleGrid();
    const shuffled = shuffleGrid(grid, seeded(3));
    expect(listGridImages(shuffled)).toEqual(listGridImages(grid));
    expect(shuffled.tracks.map((track) => track.cells.length)).toEqual([2, 2]);
    expect(shape(shuffled)).not.toEqual(shape(grid));
  });
});

describe("randomize", () => {
  it("picks a different preset and carries the photos over", () => {
    const grid = buildGridFromPreset(findPresetById("lead-two")!, [photo("a"), photo("b"), photo("c")]);
    const random = seeded(11);
    for (let run = 0; run < 30; run++) {
      const { grid: next, preset } = randomizeLayout({ grid, random });
      expect(preset.id).not.toBe("lead-two");
      expect(listGridImages(next).filter(Boolean)[0]?.alt).toBe("a");
    }
  });

  it("gets dropped photos back when the next layout has room", () => {
    const remembered = ["a", "b", "c", "d", "e"].map((name) => photo(name));
    const pair = buildGridFromPreset(findPresetById("pair")!, remembered);
    expect(listGridImages(pair).map((image) => image?.alt)).toEqual(["a", "b"]);
    const images = rememberGridImages({ grid: swapCellImages({ grid: pair, from: { trackIndex: 0, cellIndex: 0 }, to: { trackIndex: 1, cellIndex: 0 } }), remembered });
    const leadThree = buildGridFromPreset(findPresetById("lead-three")!, images);
    expect(listGridImages(leadThree).map((image) => image?.alt)).toEqual(["b", "a", "c", "d"]);
  });
});

describe("isGridImageAssetName", () => {
  it("spots grids saved as images, not other photos", () => {
    expect(isGridImageAssetName(`${GRID_IMAGE_ASSET_PREFIX}, 4 photos`)).toBe(true);
    expect(isGridImageAssetName("Image grid ideas.jpg")).toBe(false);
    expect(isGridImageAssetName("Ocean")).toBe(false);
  });
});
