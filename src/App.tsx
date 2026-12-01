import { Navigate, Route, Routes } from 'react-router-dom';
import AppLayout from './layouts/AppLayout';
import DataSourcePage from './pages/DataSource';
import AssetsPage from './pages/Assets';
import FlowListPage from './pages/FlowList';
import FlowEditorPage from './pages/FlowEditor';
import LogsPage from './pages/Logs';
import DownloadsPage from './pages/Downloads';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/data-source" replace />} />
        <Route path="/data-source" element={<DataSourcePage />} />
        <Route path="/assets" element={<AssetsPage />} />
        <Route path="/flow" element={<FlowListPage />} />
        <Route path="/flow/:flowId/editor" element={<FlowEditorPage />} />
        <Route path="/logs" element={<LogsPage />} />
        <Route path="/downloads" element={<DownloadsPage />} />
        <Route path="*" element={<Navigate to="/data-source" replace />} />
      </Route>
    </Routes>
  );
}
