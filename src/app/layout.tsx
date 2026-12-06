import type { Metadata } from "next";
import "@/styles/globals.css";
import SessionAppProvider from "@/components/auth/SessionAppProvider";

export const metadata: Metadata = {
  title: {
    default: "Product Tracking System (PTS) - Biopharma",
    template: "%s | PTS Biopharma",
  },
  description: "GMP Electronic Product Tracking System with Hold-Time Compliance & Audit Trail",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200"
          rel="stylesheet"
        />
      </head>
      <body className="bg-surface font-body-md text-on-surface antialiased">
        <SessionAppProvider>{children}</SessionAppProvider>
      </body>
    </html>
  );
}

