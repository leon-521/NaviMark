import { BrowserRouter, Route, Routes } from 'react-router';
import { AdminConsolePage } from '../features/admin/admin-console-page.js';
import { LoginPage } from '../features/auth/login-page.js';
import { ShareTargetPage } from '../features/bookmarks/share-target-page.js';
import { UnifiedHomePage } from '../features/bookmarks/unified-home-page.js';
import { SetupWizardPage } from '../features/setup/setup-wizard-page.js';
import { ShareGroupPage } from '../features/share/share-group-page.js';

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<UnifiedHomePage />} />
        <Route path="/share-target" element={<ShareTargetPage />} />
        <Route path="/s/:token" element={<ShareGroupPage />} />
        <Route path="/setup" element={<SetupWizardPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin/*" element={<AdminConsolePage />} />
      </Routes>
    </BrowserRouter>
  );
}
