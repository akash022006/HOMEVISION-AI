import {
  BookmarkCheck,
  Box,
  CheckCircle2,
  Clock3,
  FolderKanban,
  PlusSquare,
  UploadCloud,
} from 'lucide-react'
import courtyardPavilionImg from '../assets/projects/courtyard-pavilion.jpg'
import nordicGableImg from '../assets/projects/nordic-gable.jpg'
import urbanTownhouseImg from '../assets/projects/urban-townhouse.jpg'
import villaHorizonImg from '../assets/projects/villa-horizon.jpg'

export const DASHBOARD_STATS = [
  {
    label: 'Total Projects',
    value: 12,
    helper: '+2 added this month',
    icon: FolderKanban,
    accentClass: 'bg-blue-50 text-blue-600',
  },
  {
    label: 'Completed Models',
    value: 5,
    helper: 'Ready for 3D walkthrough',
    icon: CheckCircle2,
    accentClass: 'bg-emerald-50 text-emerald-600',
  },
  {
    label: 'Processing Projects',
    value: 2,
    helper: 'Floor plan parsing queue',
    icon: Clock3,
    accentClass: 'bg-amber-50 text-amber-600',
  },
  {
    label: 'Saved Designs',
    value: 8,
    helper: 'Interior & exterior presets',
    icon: BookmarkCheck,
    accentClass: 'bg-indigo-50 text-indigo-600',
  },
]

export const QUICK_ACTIONS = [
  {
    title: 'Upload Floor Plan',
    description: 'Import JPG, PNG, or PDF blueprint',
    to: '/dashboard/upload-floor-plan',
    icon: UploadCloud,
  },
  {
    title: 'Create New Project',
    description: 'Start a fresh residential build',
    to: '/dashboard/new-project',
    icon: PlusSquare,
  },
  {
    title: 'Explore 3D Workspace',
    description: 'Inspect massing & lighting',
    to: '/dashboard/workspace-3d',
    icon: Box,
  },
  {
    title: 'View My Projects',
    description: 'Browse all 12 studio projects',
    to: '/dashboard/projects',
    icon: FolderKanban,
  },
]

export const PROJECTS = [
  {
    id: 'villa-horizon',
    name: 'Villa Horizon',
    houseType: 'Modern Villa',
    floors: 2,
    status: 'Completed',
    lastModified: 'Dec 15, 2026',
    areaSqFt: '4,200 sq ft',
    thumbnail: villaHorizonImg,
    summary: 'Cantilevered concrete and glass residence overlooking an infinity courtyard.',
  },
  {
    id: 'nordic-gable',
    name: 'Nordic Gable Residence',
    houseType: 'Contemporary Gable',
    floors: 2,
    status: 'Processing',
    lastModified: 'Dec 14, 2026',
    areaSqFt: '2,850 sq ft',
    thumbnail: nordicGableImg,
    summary: 'Scandinavian timber and white stucco family home with tall glazing.',
  },
  {
    id: 'courtyard-pavilion',
    name: 'Courtyard Pavilion',
    houseType: 'Mid-Century Courtyard',
    floors: 1,
    status: 'Completed',
    lastModified: 'Dec 11, 2026',
    areaSqFt: '2,400 sq ft',
    thumbnail: courtyardPavilionImg,
    summary: 'Single-level cedar-soffit pavilion framing a tranquil stone courtyard.',
  },
  {
    id: 'urban-townhouse',
    name: 'Urban Brick Townhouse',
    houseType: 'Urban Townhouse',
    floors: 3,
    status: 'Draft',
    lastModified: 'Dec 08, 2026',
    areaSqFt: '3,150 sq ft',
    thumbnail: urbanTownhouseImg,
    summary: 'Three-story charcoal brick city residence with planted rooftop terrace.',
  },
]
