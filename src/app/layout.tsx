import type { Metadata } from "next";
import { IBM_Plex_Sans, Noto_Sans_Bengali } from "next/font/google";
import "./globals.css";
import "leaflet/dist/leaflet.css";
import { nikosh } from "./font"; // Match the filename!

import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import AuthProvider from "@/components/AuthProvider";
import I18nProvider from "@/components/I18nProvider";
import { cn } from "@/lib/utils";

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex",
  display: "swap",
});

const notoSansBengali = Noto_Sans_Bengali({
  subsets: ["bengali"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-noto-bengali",
  display: "swap",
});

export const metadata: Metadata = {
  title: "জাতীয় প্রাদুর্ভাব পর্যবেক্ষণ প্ল্যাটফর্ম | National Outbreak Monitoring",
  description: "বাংলাদেশের সকল জেলায় রোগের প্রাদুর্ভাব পর্যবেক্ষণ ও রিপোর্টিং প্ল্যাটফর্ম।",
  icons: {
    icon: "/dghs_logo.svg",
    shortcut: "/dghs_logo.svg",
    apple: "/dghs_logo.svg",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getServerSession(authOptions);

  return (
    <html
      lang="bn"
      className={cn(ibmPlexSans.variable, notoSansBengali.variable, nikosh.variable)}
      suppressHydrationWarning
    >
      <body
        suppressHydrationWarning
        className="bg-slate-50 text-slate-900 antialiased font-sans"
      >
        <AuthProvider session={session}>
          <I18nProvider>
            {children}
          </I18nProvider>
        </AuthProvider>
      </body>
    </html>
  );
}