import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, Routes } from '@angular/router';
import { MODULE_MAP } from './core/registry';
import { HomePage } from './pages/home';
import { ListPage } from './pages/list-page';
import { NotFoundPage } from './pages/not-found';
import { RecordPage } from './pages/record-page';
import { WorkspacePage } from './pages/workspace';
import { CompanyPage } from './pages/company/company-page';
import { ReleasedProductsPage } from './pages/released-products/released-products-page';
import { LoginPage } from './pages/login';
import { AuthService } from './core/auth.service';
import { SessionService } from './core/session.service';

/** Injecting AuthService restores a saved session before the first check. */
const signedIn = () => { inject(AuthService); return inject(SessionService).signedIn(); };

/** Every page except sign-in needs a signed-in user. */
const signedInGuard = (_r: ActivatedRouteSnapshot, state: RouterStateSnapshot) =>
  signedIn() ? true : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
/** Signed-in users skip the sign-in page. */
const signedOutGuard = () => (signedIn() ? inject(Router).createUrlTree(['/']) : true);

/** Modules without a workspace (Accounts payable) open their first page instead. */
const workspaceGuard = (route: ActivatedRouteSnapshot) => {
  const mod = MODULE_MAP.get(route.paramMap.get('moduleId') ?? '');
  if (!mod) return inject(Router).createUrlTree(['/']);
  return mod.workspace ? true : inject(Router).createUrlTree(['/m', mod.id, mod.pages[0].id]);
};

/**
 * Routes are metadata-driven: four page templates serve all 20 modules.
 * They are eagerly bundled so the app ships as one self-contained file;
 * switch to loadComponent for code-splitting on a conventional host.
 */
export const routes: Routes = [
  { path: 'login', component: LoginPage, canActivate: [signedOutGuard], title: 'Sign in | SIS Infinity' },
  {
    path: '',
    canActivateChild: [signedInGuard],
    children: [
      { path: '', component: HomePage, title: 'Home | SIS Infinity' },
      { path: 'm/:moduleId', canActivate: [workspaceGuard], component: WorkspacePage },
      // Company uses a dedicated list-and-details page instead of the generic grid and form.
      { path: 'm/system-administration/companies', component: CompanyPage, title: 'Company | SIS Infinity' },
      { path: 'm/product-management/released-products', component: ReleasedProductsPage, title: 'Released Products | SIS Infinity' },
      { path: 'm/product-management/released-products/:recordId', component: ReleasedProductsPage },
      { path: 'm/system-administration/companies/:recordId', component: CompanyPage },
      { path: 'm/:moduleId/:pageId', component: ListPage },
      { path: 'm/:moduleId/:pageId/:recordId', component: RecordPage },
      { path: '**', component: NotFoundPage, title: 'Page not found | SIS Infinity' },
    ],
  },
];
