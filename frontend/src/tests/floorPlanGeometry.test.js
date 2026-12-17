import { describe, expect, it } from 'vitest'
import {
  calculateCalibration,
  commitHistory,
  createHistoryState,
  createInitialDocument,
  findNearestWall,
  formatRealArea,
  formatRealLength,
  redoHistory,
  undoHistory,
} from '../services/floorPlanGeometry'

describe('floorPlanGeometry', () => {
  it('computes calibration scale and real-world measurements accurately', () => {
    const cal = calculateCalibration({ x: 100, y: 100 }, { x: 300, y: 100 }, 10, 'Metres')
    expect(cal.pixelDistance).toBe(200)
    expect(cal.pixelsPerUnit).toBe(20)
    expect(formatRealLength(100, cal.pixelsPerUnit, cal.unit)).toBe('5.00 m')
    expect(formatRealArea(100, 80, cal.pixelsPerUnit, cal.unit)).toBe('20.0 sq m')
  })

  it('finds nearest wall segment for snapping openings', () => {
    const walls = [{ id: 'w1', x1: 0, y1: 100, x2: 200, y2: 100, thickness: 0.5 }]
    const hit = findNearestWall(walls, { x: 100, y: 112 }, 25)
    expect(hit).not.toBeNull()
    expect(hit.wall.id).toBe('w1')
    expect(hit.t).toBeCloseTo(0.5, 3)
  })

  it('supports undo and redo history transitions', () => {
    const doc0 = createInitialDocument('Feet')
    let history = createHistoryState(doc0)

    const doc1 = {
      ...doc0,
      walls: [{ id: 'w1', x1: 0, y1: 0, x2: 100, y2: 0, thickness: 0.5 }],
    }
    history = commitHistory(history, doc1)
    expect(history.present.walls).toHaveLength(1)

    history = undoHistory(history)
    expect(history.present.walls).toHaveLength(0)

    history = redoHistory(history)
    expect(history.present.walls).toHaveLength(1)
  })
})
