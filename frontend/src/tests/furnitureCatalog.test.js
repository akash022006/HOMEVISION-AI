import { describe, expect, it } from 'vitest'
import {
  findRoomPlacementCandidate,
  validateFurniturePlacement,
} from '../services/furnitureCatalog'

const MOCK_METADATA = {
  rooms: [
    {
      id: 'r-1',
      name: 'Living Room',
      width_m: 5.0,
      length_m: 5.0,
      center_x_m: 2.5,
      center_z_m: 2.5,
      min_x_m: 0.0,
      min_z_m: 0.0,
      max_x_m: 5.0,
      max_z_m: 5.0,
    },
  ],
  wall_segments_m: [
    { id: 'w-n', x1_m: 0, z1_m: 0, x2_m: 5, z2_m: 0, thickness_m: 0.25 },
    { id: 'w-e', x1_m: 5, z1_m: 0, x2_m: 5, z2_m: 5, thickness_m: 0.25 },
  ],
}

describe('furnitureCatalog validation', () => {
  it('allows valid placement inside room boundaries', () => {
    const sofa = {
      id: 'f-1',
      item_type: 'sofa',
      x_m: 2.5,
      z_m: 2.5,
      rotation_deg: 0,
    }
    expect(validateFurniturePlacement(sofa, [sofa], MOCK_METADATA)).toEqual({
      valid: true,
      reason: null,
    })
  })

  it('rejects out-of-bounds, wall-colliding, and overlapping furniture', () => {
    const oob = { id: 'f-oob', item_type: 'sofa', x_m: 10.0, z_m: 10.0, rotation_deg: 0 }
    expect(validateFurniturePlacement(oob, [oob], MOCK_METADATA).valid).toBe(false)

    const wallHit = { id: 'f-w', item_type: 'sofa', x_m: 4.8, z_m: 2.5, rotation_deg: 0 }
    expect(validateFurniturePlacement(wallHit, [wallHit], MOCK_METADATA).valid).toBe(false)

    const f1 = { id: 'f-1', item_type: 'sofa', x_m: 2.5, z_m: 2.5, rotation_deg: 0 }
    const f2 = { id: 'f-2', item_type: 'bed', x_m: 2.6, z_m: 2.6, rotation_deg: 45 }
    const overlapCheck = validateFurniturePlacement(f2, [f1, f2], MOCK_METADATA)
    expect(overlapCheck.valid).toBe(false)
    expect(overlapCheck.reason).toMatch(/overlaps/i)
  })

  it('finds non-overlapping placement inside a room', () => {
    const existing = [{ id: 'f-1', item_type: 'sofa', x_m: 2.5, z_m: 2.5, rotation_deg: 0 }]
    const { candidate, check } = findRoomPlacementCandidate(
      MOCK_METADATA.rooms[0],
      existing,
      'chair',
      MOCK_METADATA,
    )
    expect(check.valid).toBe(true)
    expect(candidate.item_type).toBe('chair')
  })
})
