import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ScrollToTop from "@/components/ScrollToTop";
import { DashboardActionsProvider } from "@/components/dashboard/DashboardActionsContext";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <DashboardActionsProvider>
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex-1">
          {children}
        </main>
        <ScrollToTop />
        <Footer />
      </div>
    </DashboardActionsProvider>
  );
}
