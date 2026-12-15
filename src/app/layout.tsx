import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Anchorline pilot", description: "News-driven paper-trading pilot for Anchorline Capital" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
