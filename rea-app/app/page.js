import Workspace from './Workspace';
import { sources } from '../lib/sources';

export default async function Home({ searchParams }) {
  const { source } = await searchParams;
  const initialSource = sources.find(item => item.id === source) ?? sources[0];
  return <Workspace key={initialSource.id} initialSource={initialSource}/>;
}
