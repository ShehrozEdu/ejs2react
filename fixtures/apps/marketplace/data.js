// In-memory data for the marketplace (no database).

const categories = [
  { slug: "books", name: "Books" },
  { slug: "games", name: "Board games" },
  { slug: "tools", name: "Tools & hardware" },
];

const products = [
  {
    id: 1,
    slug: "silent-river",
    name: "The Silent River",
    category: "books",
    price: 1499,
    salePrice: 999,
    rating: 4.5,
    stock: 12,
    tags: ["fiction", "bestseller"],
    description: "<p>A <strong>quiet</strong> novel about a town &amp; its river.</p>",
    created: "2026-03-09T14:05:00Z",
    reviews: [
      { author: "Mia", stars: 5, text: "Loved it <3", date: "2026-04-01T10:00:00Z" },
      { author: "Omar", stars: 4, text: "Slow start, great ending.", date: "2026-04-12T08:30:00Z" },
    ],
  },
  {
    id: 2,
    slug: "map-of-stars",
    name: "A Map of Stars",
    category: "books",
    price: 1899,
    salePrice: null,
    rating: 3,
    stock: 0,
    tags: [],
    description: "<p>Astronomy for beginners.</p>",
    created: "2026-01-20T09:00:00Z",
    reviews: [],
  },
  {
    id: 3,
    slug: "castle-builders",
    name: "Castle Builders",
    category: "games",
    price: 3499,
    salePrice: 2999,
    rating: 5,
    stock: 3,
    tags: ["family", "2-4 players"],
    description: "<p>Build, trade &amp; defend. <em>Ages 10+</em></p>",
    created: "2026-02-14T12:00:00Z",
    reviews: [{ author: "Lena", stars: 5, text: "Our new favourite.", date: "2026-03-01T19:45:00Z" }],
  },
  {
    id: 4,
    slug: "pocket-toolkit",
    name: "Pocket Toolkit \"Pro\"",
    category: "tools",
    price: 2450,
    salePrice: null,
    rating: 4,
    stock: 40,
    tags: ["steel"],
    description: "<p>12 tools in one.</p><ul><li>Pliers</li><li>Knife</li></ul>",
    created: "2025-11-30T16:20:00Z",
    reviews: [],
  },
  {
    id: 5,
    slug: "dice-tower",
    name: "Dice Tower",
    category: "games",
    price: 1250,
    salePrice: null,
    rating: 2.5,
    stock: 7,
    tags: ["accessory"],
    description: "<p>Fair rolls, every time.</p>",
    created: "2026-05-02T11:11:00Z",
    reviews: [],
  },
];

const users = [{ id: 1, name: "Ada Lovelace", email: "ada@example.com", password: "secret", role: "admin" }];

const orders = [
  { id: "A-1001", userId: 1, status: "shipped", total: 2499, placed: "2026-04-02T10:00:00Z", items: 2 },
  { id: "A-1002", userId: 1, status: "processing", total: 3499, placed: "2026-05-10T15:30:00Z", items: 1 },
  { id: "A-1003", userId: 1, status: "cancelled", total: 1250, placed: "2026-05-11T09:15:00Z", items: 1 },
];

module.exports = { categories, products, users, orders };
