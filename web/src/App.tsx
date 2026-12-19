import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom"

import { AppShell } from "@/components/app-shell"
import { HomePage } from "@/pages/home"
import { IntelligencePage } from "@/pages/intelligence"
import { JobsPage } from "@/pages/jobs"

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="intelligence" element={<IntelligencePage />} />
          <Route path="jobs" element={<JobsPage key="browse" />} />
          <Route path="saved" element={<JobsPage key="saved" savedOnly />} />
          <Route path="*" element={<Navigate replace to="/" />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
