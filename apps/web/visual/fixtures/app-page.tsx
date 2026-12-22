/** Stands in for the signed-in app around a page component. */
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";

/**
 * The app shell's content area: the full phone width, and beside the 16rem
 * sidebar on desktop.
 */
export const APP_PAGE_CLASS =
	"bg-background text-foreground p-4 md:w-5xl md:p-6";

/** Gives a page's `Link`s a router. Wait for content: it mounts asynchronously. */
export function inRouter(ui: React.ReactNode): React.ReactElement {
	const router = createRouter({
		routeTree: createRootRoute({ component: () => ui }),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	return <RouterProvider router={router} />;
}
