'use client';

import React from 'react';
import { AuthGuard } from '@/components/auth-guard';
import { TaskAssignmentWorkspace } from '@/components/task-assignment-workspace';

export default function AdminTasksPage() {
  return (
    <AuthGuard allowedRoles={['admin']}>
      <TaskAssignmentWorkspace isAdminView />
    </AuthGuard>
  );
}
