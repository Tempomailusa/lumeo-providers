import { Post, ProviderContext } from "../types";
import { getBaseUrl } from "../getBaseUrl";
import { throwProviderError } from "../providerErrors";

export const getPosts = async function ({
  filter,
  page,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const { axios, cheerio, commonHeaders } = providerContext;
  const baseUrl = await getBaseUrl("4khdhub");
  const url = `${baseUrl + filter}/page/${page}`;
  console.log("4khdhubGetPosts url", url);
  return posts({ baseUrl, url, signal, axios, cheerio, commonHeaders, operation: "posts" });
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const { axios, cheerio, commonHeaders } = providerContext;
  const baseUrl = await getBaseUrl("4khdhub");
  const encodedQuery = encodeURIComponent(searchQuery.trim());
  const url =
    page == 1
      ? `${baseUrl}/?s=${encodedQuery}`
      : `${baseUrl}/page/${page}?s=${encodedQuery}`;
  console.log("4khdhubGetSearchPosts url", url);
  return posts({ baseUrl, url, signal, axios, cheerio, commonHeaders, operation: "search posts" });
};

async function posts({
  baseUrl,
  url,
  signal,
  axios,
  cheerio,
  commonHeaders,
  operation,
}: {
  baseUrl: string;
  url: string;
  signal: AbortSignal;
  axios: ProviderContext["axios"];
  cheerio: ProviderContext["cheerio"];
  commonHeaders?: Record<string, string>;
  operation: string;
}): Promise<Post[]> {
  try {
    let data = "";
    try {
      const res = await axios.get(url, {
        headers: {
          ...commonHeaders,
          Referer: `${baseUrl}/`,
        },
        signal,
        timeout: 12000,
      });
      data = typeof res.data === "string" ? res.data : String(res.data || "");
    } catch (axiosErr) {
      const res = await fetch(url, {
        signal,
        headers: commonHeaders,
      });
      if (!res.ok) {
        throw axiosErr instanceof Error
          ? axiosErr
          : new Error(`HTTP ${res.status} ${res.statusText} | URL ${url}`);
      }
      data = await res.text();
    }
    const $ = cheerio.load(data);
    const catalog: Post[] = [];
    $(".card-grid")
      .children()
      .map((i, element) => {
        const title = $(element).find(".movie-card-title").text();
        const link = $(element).attr("href");
        const image = $(element).find("img").attr("src");
        // console.log(
        //   "4khdhubGetPosts title",
        //   title,
        //   "link",
        //   link,
        //   "image",
        //   image
        // );
        if (title && link && image) {
          const postUrl = new URL(link, `${baseUrl}/`);
          catalog.push({
            title: title,
            link: `${postUrl.pathname}${postUrl.search}${postUrl.hash}`,
            image: image,
          });
        }
      });
    return catalog;
  } catch (err) {
    throwProviderError("4KHDHub", operation, err);
  }
}
