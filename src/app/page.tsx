// src/app/page.tsx
import { Suspense } from 'react';
import MovimentoDiarioView from '@/src/components/estica/MovimentoDiarioView';

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <MovimentoDiarioView />
    </Suspense>
  );
}
