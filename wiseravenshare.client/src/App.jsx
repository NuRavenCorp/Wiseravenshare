import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import { PlayerProvider, usePlayer } from '@/lib/PlayerContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import ScrollToTop from './components/ScrollToTop';
import ProtectedRoute from '@/components/ProtectedRoute';
import MiniPlayerBar from '@/components/media/MiniPlayerBar';
// Add page imports here
import Home from '@/pages/Home';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import AdminAccess from '@/pages/AdminAccess';
import AdminDashboard from '@/pages/admin/AdminDashboard';
import AiNews from '@/pages/AiNews';
import SocialHub from '@/pages/SocialHub';
import Messages from '@/pages/Messages';
import Dashboard from '@/pages/Dashboard';
import TruthSeeker from '@/pages/TruthSeeker';
import JournalismDashboard from '@/pages/JournalismDashboard';
import Ravensight from '@/pages/Ravensight';
import Podcasts from '@/pages/Podcasts';
import Performance from '@/pages/Performance';
import KaraokePage from '@/pages/KaraokePage';
import Library from '@/pages/Library';
import Media from '@/pages/Media';
import FMRadioPage from '@/pages/FMRadioPage';
import RavenChat from '@/pages/RavenChat';
import GoLivePage from '@/pages/GoLivePage';
import PlannerPage from '@/pages/PlannerPage';
import NotificationsPage from '@/pages/NotificationsPage';
import JoinFeed from '@/pages/JoinFeed';
import Privacy from '@/pages/Privacy';
import Terms from '@/pages/Terms';
import CookiePolicy from '@/pages/CookiePolicy';
import AdminRoute from '@/components/AdminRoute';
import CreatePostButton from '@/components/feed/CreatePostButton';
import { MediaExperienceProvider } from '@/components/media/MediaExperience';
import { AccessGateProvider } from '@/components/common/FeatureGate';
import { detectMobileDevice } from '@/lib/mobileDetection';

// Adds bottom padding when the mini player is visible so content isn't hidden
function PlayerBarSpacer() {
  const { currentTrack } = usePlayer();
  return currentTrack ? <div className="h-16" aria-hidden="true" /> : null;
}

function AutoMobileRoute() {
  const { isMobile } = detectMobileDevice();
  return isMobile ? <Navigate to="/mobile" replace /> : <Home />;
}

function MobileHomeRoute() {
  const { isMobile } = detectMobileDevice();
  return isMobile ? <Home /> : <Navigate to="/" replace />;
}

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, navigateToLogin } = useAuth();

  // Show loading spinner while checking app public settings or auth
  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background/90 backdrop-blur-sm">
        <div className="w-10 h-10 border-4 border-primary/25 border-t-primary rounded-full animate-spin"></div>
      </div>
    );
  }

  // Handle authentication errors
  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required') {
      // Redirect to login automatically
      navigateToLogin();
      return null;
    }
  }

  // Render the main app
  return (
    <MediaExperienceProvider>
    <div className="app-shell">
      <PlayerBarSpacer />
      <Routes>
        {/* Add your page Route elements here */}
        <Route path="/" element={<AutoMobileRoute />} />
        <Route path="/mobile" element={<MobileHomeRoute />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/admin-access" element={<AdminAccess />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/Privacy" element={<Navigate to="/privacy" replace />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/Terms" element={<Navigate to="/terms" replace />} />
        <Route path="/cookies" element={<CookiePolicy />} />
        <Route path="/Cookies" element={<Navigate to="/cookies" replace />} />
        <Route path="/join-feed" element={<JoinFeed />} />
        <Route path="/social" element={<SocialHub />} />
        <Route path="/live/:roomId" element={<GoLivePage />} />
        <Route path="/live" element={<Navigate to="/go-live" replace />} />
        <Route path="/golive" element={<Navigate to="/go-live" replace />} />
        <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
          <Route path="/ai-news" element={<AiNews />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/profile" element={<Navigate to="/dashboard?tab=profile" replace />} />
          <Route path="/settings" element={<Navigate to="/dashboard?tab=profile" replace />} />
          <Route path="/media" element={<Media />} />
          <Route path="/fm-radio" element={<FMRadioPage />} />
          <Route path="/ravenchat" element={<RavenChat />} />
          <Route path="/truthseeker" element={<TruthSeeker />} />
          <Route path="/journalism" element={<JournalismDashboard />} />
          <Route path="/ravensight" element={<Ravensight />} />
          <Route path="/podcasts" element={<Podcasts />} />
          <Route path="/performance" element={<Performance />} />
          <Route path="/karaoke" element={<KaraokePage />} />
          <Route path="/library" element={<Library />} />
          <Route path="/go-live" element={<GoLivePage />} />
          <Route path="/go-live/:roomId" element={<GoLivePage />} />
          <Route path="/planner" element={<PlannerPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/python-features" element={<Navigate to="/" replace />} />
          <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
        </Route>
        <Route path="*" element={<PageNotFound />} />
      </Routes>
      <CreatePostButton />
    </div>
    </MediaExperienceProvider>
  );
};


function App() {

  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <AccessGateProvider>
          <Router>
            <PlayerProvider>
              <ScrollToTop />
              <AuthenticatedApp />
              <MiniPlayerBar />
            </PlayerProvider>
          </Router>
          <Toaster />
        </AccessGateProvider>
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App
