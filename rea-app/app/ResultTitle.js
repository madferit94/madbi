'use client';

import { useParams } from 'next/navigation';

export default function ResultTitle({ cellId, included, children }) {
  const { id } = useParams();
  if (!included) return children;
  return <a href={`/analysis/${id}/results/${cellId}`}>{children}</a>;
}
