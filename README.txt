NOVACART E-COMMERCE DEMO
========================

HOW TO RUN
1. Extract the ZIP file.
2. Open the novacart-store folder in VS Code.
3. Open index.html with Live Server (recommended), or open index.html in your browser.

PAGES
- index.html: Home page
- shop.html: Product catalog, category filters and product search
- offers.html: Discount and delivery offer page
- contact.html: Contact form demo
- assets/style.css: Shared responsive styles
- assets/app.js: Shared JavaScript, cart and product data

WORKING FEATURES
- All navigation links open their own pages.
- Product search and category filters work on the Shop page.
- Add-to-cart, remove-from-cart and subtotal work.
- Cart is saved in browser LocalStorage and remains available between pages.
- Coupon code copy button works where clipboard permission is available.
- Contact form validates required fields and shows a demo confirmation.

IMPORTANT
This is a frontend demo. Checkout does not take payment, the contact form does not send email,
and products are sample catalog items. To launch a real store, connect a backend/database,
order management, email service and a secure payment gateway.

AI-STYLE CHAT WIDGET
- Floating Ask Nova button appears on all pages.
- Opens a chat panel with quick prompts and demo replies.
- This is a frontend demo assistant, not a connected generative AI model.
- Connect a secure backend and AI API to enable real AI responses; do not expose API keys in browser JavaScript.

VIRTUAL TRY-ON (tryon.html + assets/tryon.js)
- Customer uploads a photo or uses the camera, picks items, drags/resizes/rotates them, and can download the preview.
- Photos stay in the browser; nothing is uploaded.
- For best results add a transparent PNG per product: products[i].tryon="images/shirt.png" in assets/app.js.
- For realistic AI try-on (fabric, body shape) connect a backend try-on API.

AI REALISTIC TRY-ON (server.js)
1. Install Node.js 18+ (nodejs.org).
2. In this folder: npm install
3. Copy .env.example to .env and paste your Gemini API key (aistudio.google.com).
4. npm start  ->  open http://localhost:3000
5. On the Try On page: add photo, pick items, click "See it on me realistically (AI)".
The key stays on the server. Image models usually need a billing-enabled Google key. Each try-on costs a small amount.
