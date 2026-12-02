import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/components/auth-provider";
import { AppShell } from "@/components/app-shell";

const khmer = localFont({
  src: [
    { path: "./fonts/battambang-khmer-400.woff2", weight: "400" },
    { path: "./fonts/battambang-khmer-700.woff2", weight: "700" },
  ],
  variable: "--font-khmer",
  display: "swap",
  fallback: ["Khmer OS Battambang", "Battambang", "sans-serif"],
  declarations: [
    { prop: "size-adjust", value: "112%" },
    { prop: "unicode-range", value: "U+1780-17FF, U+19E0-19FF, U+200B-200D, U+25CC" },
  ],
});

export const metadata: Metadata = {
  title: { default: "GMS-BMC — Garage Management System", template: "%s · GMS-BMC" },
  description: "ICT BMC Enterprise Automotive Workshop, Inventory, CRM & Dual-Currency (USD/KHR) Platform",
};

const themeScript = `try{var t=localStorage.getItem("gms.theme");if(t)document.documentElement.dataset.theme=t;var a=localStorage.getItem("gms.accent");if(a)document.documentElement.dataset.accent=a;var x=localStorage.getItem("gms.text");if(x&&x!=="md")document.documentElement.dataset.text=x}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={khmer.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </body>
    </html>
  );
}
