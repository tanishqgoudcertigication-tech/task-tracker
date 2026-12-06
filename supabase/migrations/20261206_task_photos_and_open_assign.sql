-- Optional reference SQL migration documenting open task assignment policies
-- and task/submission photo metadata columns.
-- Note: The application stores task assignment metadata and proof images in the
-- private `proofs` Storage bucket via authenticated Next.js API routes so the app
-- works cleanly without requiring manual column migrations.

-- Allow all authenticated users to view teammate profiles for task assignment
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'profiles' AND policyname = 'Authenticated users can read team profiles'
  ) THEN
    CREATE POLICY "Authenticated users can read team profiles"
      ON public.profiles FOR SELECT
      TO authenticated
      USING (true);
  END IF;
END $$;

-- Allow any authenticated user to create tasks assigned to anyone
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'tasks' AND policyname = 'Authenticated users can create tasks'
  ) THEN
    CREATE POLICY "Authenticated users can create tasks"
      ON public.tasks FOR INSERT
      TO authenticated
      WITH CHECK (true);
  END IF;
END $$;
