import { Link } from 'react-router-dom';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';
import SEOHead from '../components/SEOHead';
import { Button } from '@/components/ui/button';
import { Search, Home } from 'lucide-react';

export default function NotFoundPage() {
  return (
    <div className="min-h-screen bg-background page-transition">
      <SEOHead
        title="Page Not Found - Summerland Estates"
        description="The page you're looking for doesn't exist. Browse the Summerland Estates directory of estate professionals instead."
        noIndex
      />
      <NavBar />
      <main className="pt-32 pb-24">
        <div className="container mx-auto px-8 max-w-2xl text-center">
          <p className="text-sm font-medium tracking-[0.3em] text-[#8A8279] mb-4">404</p>
          <h1 className="text-4xl md:text-5xl font-heading font-bold text-foreground mb-4">
            Page Not Found
          </h1>
          <p className="text-muted-foreground mb-10 max-w-md mx-auto">
            The page you're looking for may have moved or no longer exists. Let's get you back to the estate.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Button asChild className="bg-primary text-primary-foreground hover:bg-primary/90">
              <Link to="/search">
                <Search className="w-4 h-4 mr-2" />
                Search Professionals
              </Link>
            </Button>
            <Button asChild variant="outline" className="border-[#A89F91] text-[#A89F91] hover:bg-[#A89F91] hover:text-white">
              <Link to="/">
                <Home className="w-4 h-4 mr-2" />
                Back to Home
              </Link>
            </Button>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
