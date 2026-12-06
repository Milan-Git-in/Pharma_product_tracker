import type { MetadataRoute } from "next";

// Internal GMP application — never crawl or index.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", disallow: "/" },
  };
}
