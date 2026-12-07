import { AuthGuard } from '@/components/auth-guard';
import { ChatWorkspace } from '@/components/chat/chat-workspace';

export default function ChatPage() {
  return (
    <AuthGuard allowedRoles={['admin', 'teammate']}>
      <ChatWorkspace />
    </AuthGuard>
  );
}
