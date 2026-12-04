import { Route, Routes } from 'react-router-dom'
import { BuilderPage } from '@/pages/BuilderPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { ResultsPage } from '@/pages/ResultsPage'
import { StrategiesPage } from '@/pages/StrategiesPage'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<DashboardPage />} />
      <Route path="/builder" element={<BuilderPage />} />
      <Route path="/builder/:id" element={<BuilderPage />} />
      <Route path="/strategies" element={<StrategiesPage />} />
      <Route path="/results/:id" element={<ResultsPage />} />
    </Routes>
  )
}
