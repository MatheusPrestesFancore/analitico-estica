// src/app/movimento-diario/page.tsx
import { Suspense } from 'react';
import MovimentoDiarioView from '@/src/components/estica/MovimentoDiarioView';

export default function MovimentoDiarioPage() {
  return (
    <Suspense fallback={null}>
      <MovimentoDiarioView />
    </Suspense>
  );
}
