import { slugify } from "~/utils";

export const postUrl = (title: string) => `/blog/${slugify(title)}`;
