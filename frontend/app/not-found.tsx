import Link from 'next/link';
import Navbar from '@/components/Navbar';
import { Gavel } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar />
      <main className="flex-grow flex items-center justify-center px-4">
        <div className="card max-w-md w-full p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-indigo-50 flex items-center justify-center mx-auto mb-4">
            <Gavel className="w-8 h-8 text-indigo-600" />
          </div>
          <h1 className="text-3xl font-extrabold text-gray-900 mb-2">404</h1>
          <p className="text-sm text-gray-500 mb-6">
            The page or auction you&apos;re looking for could not be found.
          </p>
          <Link href="/" className="btn-primary inline-flex">
            Back to Auctions
          </Link>
        </div>
      </main>
    </div>
  );
}
