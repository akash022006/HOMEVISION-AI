import { Map, Palette, Settings, Sofa } from 'lucide-react'
import { Navigate, Route, Routes } from 'react-router-dom'
import ProtectedRoute from './components/auth/ProtectedRoute'
import { AuthProvider } from './context/AuthContext'
import DashboardLayout from './layouts/DashboardLayout'
import MainLayout from './layouts/MainLayout'
import DashboardPage from './pages/DashboardPage'
import FloorPlanEditorPage from './pages/FloorPlanEditorPage'
import FloorPlanUploadPage from './pages/FloorPlanUploadPage'
import HomePage from './pages/HomePage'
import LoginPage from './pages/LoginPage'
import MyProjectsPage from './pages/MyProjectsPage'
import ProjectDetailPage from './pages/ProjectDetailPage'
import RegisterPage from './pages/RegisterPage'
import Workspace3DPage from './pages/Workspace3DPage'
import WorkspaceSectionPage from './pages/WorkspaceSectionPage'

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<DashboardLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="new-project" element={<FloorPlanUploadPage />} />
            <Route path="upload-floor-plan" element={<FloorPlanUploadPage />} />
            <Route path="floor-plan-editor" element={<FloorPlanEditorPage />} />
            <Route path="projects" element={<MyProjectsPage />} />
            <Route path="projects/:projectId" element={<ProjectDetailPage />} />
            <Route
              path="floor-plans"
              element={
                <WorkspaceSectionPage
                  title="Floor Plan Library"
                  subtitle="Browse reusable residential floor plan templates and blueprint presets."
                  icon={Map}
                  highlights={[
                    {
                      title: 'Single-Story Layouts',
                      description: 'Courtyard and ranch blueprints prepared for quick 3D conversion.',
                    },
                    {
                      title: 'Two-Story Villas',
                      description: 'Open-plan living zones paired with upper-level bedroom suites.',
                    },
                    {
                      title: 'Custom Uploads',
                      description: 'Your uploaded CAD, PDF, and PNG floor plans will appear here.',
                    },
                  ]}
                />
              }
            />
            <Route path="workspace-3d" element={<Workspace3DPage />} />
            <Route
              path="interior"
              element={
                <WorkspaceSectionPage
                  title="Interior Design"
                  subtitle="Curate room palettes, flooring, lighting fixtures, and furniture layouts."
                  icon={Sofa}
                  highlights={[
                    {
                      title: 'Material Swatches',
                      description: 'Warm oak, terrazzo, brushed brass, and natural plaster finishes.',
                    },
                    {
                      title: 'Room Staging',
                      description: 'Living, kitchen, and primary suite layout presets.',
                    },
                    {
                      title: 'Lighting Moods',
                      description: 'Warm ambient and architectural cove lighting profiles.',
                    },
                  ]}
                />
              }
            />
            <Route
              path="exterior"
              element={
                <WorkspaceSectionPage
                  title="Exterior Design"
                  subtitle="Explore facade cladding, roof profiles, glazing, and landscape surroundings."
                  icon={Palette}
                  highlights={[
                    {
                      title: 'Facade Finishes',
                      description: 'Architectural concrete, cedar siding, limewash stucco, and brick.',
                    },
                    {
                      title: 'Roof & Glazing',
                      description: 'Flat cantilevered roofs, pitched gables, and slim steel frames.',
                    },
                    {
                      title: 'Site Landscaping',
                      description: 'Courtyard stone gardens, water features, and terrace greenery.',
                    },
                  ]}
                />
              }
            />
            <Route
              path="settings"
              element={
                <WorkspaceSectionPage
                  title="Settings"
                  subtitle="Manage architectural studio defaults, units, and workspace preferences."
                  icon={Settings}
                  highlights={[
                    {
                      title: 'Measurement Units',
                      description: 'Switch between Imperial (sq ft) and Metric (sq m) dimensions.',
                    },
                    {
                      title: 'Render Quality',
                      description: 'Configure preview resolution and viewport performance defaults.',
                    },
                    {
                      title: 'Studio Profile',
                      description: 'Workspace branding and team collaboration preferences.',
                    },
                  ]}
                />
              }
            />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}
