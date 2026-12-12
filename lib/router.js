const singleInstance = require('./single-instance');
const Route = require('./route');
const utils = require('./utils');
const errors = require('./errors');
const historyActions = require('./constants/history-actions');

module.exports = class Router {
  /**
   * @param {Object} options - The router options.
   * @param {history} options.history - The history.
   * @param {React.Component|null} options.errorComponent - The error component.
   * @param {Array<{
   *    name: string,
   *    uri: string,
   *    isAbstract: (boolean|null),
   *    onEnter: (Function|null),
   *    resolve: ({resourceName: Promise<Object>}|null),
   *    component: (React.Component|null),
   *    loadComponent: (Function|null),
   *    dismissalDelay: (number|null)
   *  }>} options.routes - Routes settings.
   *
   * @property {history} history
   * @property {Array<Route>} routes
   * @property {React.Component|null} errorComponent
   * @property {Array<{name: (string|null), routerView: RouterView}>} views
   * @property {{
   *    changeStart: Array<{id: string, func: (action: string, toState: {name: string, params: Object}, fromState: {name: string, params: Object}, next: Function) => void}>,
   *    changeSuccess: Array<{id: string, func: (action: string, toState: {name: string, params: Object}, fromState: {name: string, params: Object}) => void}>,
   *    changeError: Array<{id: string, func: (error: Error) => void}>
   *  }} eventHandlers
   * @property {Route} currentRoute
   * @property {Object} currentParams
   * @property {{routeName: {resolveKey: Object}}} currentResolveData
   * @property {boolean} isStart
   * @property {boolean} isReloadNextHistoryChange
   * @property {Promise<[history.action, previousRoute, previousParams, nextRoute, nextParams, props]>} promise
   */
  constructor({history, errorComponent, routes}) {
    singleInstance.setRouter(this);
    this.isStart = false;
    this.views = [];
    this.eventHandlers = {
      changeStart: [],
      changeSuccess: [],
      changeError: [],
    };
    this.history = history;
    this.errorComponent = errorComponent;
    this.routes = [];
    this.currentRoute = null;
    this.currentParams = {};
    this.currentResolveData = {};

    this.onHistoryChange = this.onHistoryChange.bind(this);
    this.start = this.start.bind(this);
    this.registerRouterView = this.registerRouterView.bind(this);
    this.reload = this.reload.bind(this);
    this.go = this.go.bind(this);
    this.renderError = this.renderError.bind(this);
    this.broadcastStartEvent = this.broadcastStartEvent.bind(this);
    this.broadcastSuccessEvent = this.broadcastSuccessEvent.bind(this);
    this.broadcastErrorEvent = this.broadcastErrorEvent.bind(this);
    this.listen = this.listen.bind(this);
    this.getCurrentRoute = this.getCurrentRoute.bind(this);
    this.findRouteByName = this.findRouteByName.bind(this);
    this.findRoute = this.findRoute.bind(this);

    routes.forEach(route => {
      this.routes.push(Route.fromOptionWithRoutes(route, this.routes));
    });
    this.history.listen(this.onHistoryChange);
  }

  /**
   * @param {Object} update - The history update.
   * @param {history.location} update.location - The history.location.
   * @param {string} update.action - "PUSH|REPLACE|POP|RELOAD|INITIAL"
   * @returns {undefined}
   */
  onHistoryChange({location, action}) {
    const {isReloadNextHistoryChange} = this;
    const previousRoute = this.currentRoute;
    const previousParams = this.currentParams;
    let nextRoute;
    let nextParams;

    this.isReloadNextHistoryChange = false;
    if (location.state) {
      nextRoute = utils.findRouteByNameInRoutes(location.state.name, this.routes);
      nextParams = location.state.params;
    } else {
      nextRoute = this.findRoute(location);
      nextParams = utils.parseRouteParams(location, nextRoute);
    }

    const reusableResolveData = {};
    const nextRouteChain = [...nextRoute.parents, nextRoute];
    let isBackToParent = previousRoute.name.indexOf(`${nextRoute.name}.`) === 0 && !isReloadNextHistoryChange;
    let changeViewIndex = 0;

    if (this.promise && !isReloadNextHistoryChange) {
      // If the first ChangeStart event was be canceled, the promise is null.
      for (let index = 0; index < nextRouteChain.length; index += 1) {
        const route = nextRouteChain[index];
        const view = this.views[index];

        if (view && route.name === view.name) {
          // The names match, so route is what a lookup by view.name returns:
          // compare this route's own uri under the previous and the next params.
          const previousPartialUri = route.generateUri(previousParams);
          const nextPartialUri = route.generateUri(nextParams);
          if (previousPartialUri !== nextPartialUri) {
            changeViewIndex = index;
            break;
          }
        } else {
          changeViewIndex = index;
          break;
        }

        reusableResolveData[route.name] = this.currentResolveData[route.name];
      }
    }

    if (isBackToParent && !changeViewIndex) {
      changeViewIndex = nextRouteChain.length;
    } else {
      isBackToParent = false;
    }

    this.promise = this.broadcastStartEvent({
      action,
      previousRoute,
      previousParams,
      nextRoute,
      nextParams,
    })
      .then(() => utils.fetchResolveData(nextRoute, nextParams, reusableResolveData, this.history))
      .then(resolveData => {
        const props = {
          ...utils.flattenResolveData(resolveData),
          key: Math.random().toString(36),
          params: nextParams,
        };
        this.currentRoute = nextRoute;
        this.currentParams = nextParams;
        this.currentResolveData = resolveData;
        this.views.splice(changeViewIndex + 1);

        // The router view of this depth is not registered yet when its render was
        // deferred, which a concurrent root does. registerRouterView() picks the
        // dispatch up from this.promise as soon as the view registers.
        const changeView = this.views[changeViewIndex];

        if (isBackToParent) {
          // Destroy changeViewIndex view.
          const dismiss = () => {
            // Read the view again rather than closing over it: dismissalDelay
            // can defer this until another navigation has replaced it.
            const dismissedView = this.views[changeViewIndex];

            if (!dismissedView) {
              return;
            }

            dismissedView.name = null;
            dismissedView.routerView.dispatch({route: null});
          };

          if (typeof nextRouteChain[changeViewIndex - 1].onEnter === 'function') {
            nextRouteChain[changeViewIndex - 1].onEnter(props);
          }

          if (previousRoute.dismissalDelay == null) {
            dismiss();
          } else {
            setTimeout(dismiss, previousRoute.dismissalDelay);
          }
        } else if (changeView) {
          changeView.name = nextRouteChain[changeViewIndex].name;
          changeView.routerView.dispatch({
            route: nextRouteChain[changeViewIndex],
            props,
          });
        }

        if (isBackToParent || (changeView && nextRouteChain.length === changeViewIndex + 1)) {
          this.broadcastSuccessEvent({
            action, previousRoute, previousParams, nextRoute, nextParams,
          });
        }

        return [action, previousRoute, previousParams, nextRoute, nextParams, props];
      })
      .catch(error => {
        if (error instanceof errors.URLChangedError) {
          return;
        }

        if (this.errorComponent) {
          this.views.splice(1);

          const [rootView] = this.views;

          rootView.name = null;
          rootView.routerView.dispatch({
            route: {component: this.errorComponent},
            props: {error},
          });
        }

        this.broadcastErrorEvent(error);
      });
  }

  /**
   * Start dispatch routes.
   * @returns {undefined}
   */
  start() {
    if (this.isStart) {
      return;
    }

    const currentRoute = this.getCurrentRoute();
    const currentParams = utils.parseRouteParams(this.history.location, currentRoute);
    this.currentRoute = currentRoute;
    this.currentParams = currentParams;
    this.isStart = true;

    this.promise = this.broadcastStartEvent({
      action: historyActions.INITIAL,
      nextRoute: currentRoute,
      nextParams: currentParams,
    })
      .then(() => utils.fetchResolveData(currentRoute, currentParams, {}, this.history))
      .then(resolveData => {
        const props = {
          ...utils.flattenResolveData(resolveData),
          key: Math.random().toString(36),
          params: currentParams,
        };
        const routeChain = [...currentRoute.parents, currentRoute];
        this.currentResolveData = resolveData;

        this.views[0].routerView.dispatch({route: routeChain[0], props});
        if (routeChain.length === 1) {
          // The last one.
          this.broadcastSuccessEvent({
            action: historyActions.INITIAL,
            previousRoute: null,
            previousParams: null,
            nextRoute: currentRoute,
            nextParams: currentParams,
          });
        }

        return [historyActions.INITIAL, null, null, currentRoute, currentParams, props];
      })
      .catch(error => {
        if (error instanceof errors.URLChangedError) {
          return;
        }

        if (this.errorComponent) {
          this.views[0].name = null;
          this.views[0].routerView.dispatch({
            route: {component: this.errorComponent},
            props: {error},
          });
        }

        this.broadcastErrorEvent(error);
      });
  }

  /**
   * RouterView will call this method in the constructor.
   * @param {RouterView} routerView - The router view.
   * @returns {undefined}
   */
  registerRouterView(routerView) {
    const currentRoute = this.currentRoute || this.getCurrentRoute();
    const routeChain = [...currentRoute.parents, currentRoute];
    const viewsIndex = this.views.length;

    if (viewsIndex < routeChain.length) {
      this.views.push({routerView, name: routeChain[viewsIndex].name});
    } else {
      this.views.push({routerView, name: null});
    }

    if (!this.isStart) {
      this.start();
    } else if (this.promise) {
      this.promise
        .then(result => {
          if (!result) {
            // The pending navigation was dropped by a URL change; the next one
            // dispatches this view.
            return;
          }

          const [action, previousRoute, previousParams, targetRoute, nextParams, props] = result;
          const routeChain = [...targetRoute.parents, targetRoute];
          routerView.dispatch({route: routeChain[viewsIndex], props});
          if (routeChain.length === viewsIndex + 1) {
            this.broadcastSuccessEvent({
              action,
              previousRoute,
              previousParams,
              nextRoute: targetRoute,
              nextParams,
            });
          }

          return [action, previousRoute, previousParams, targetRoute, nextParams, props];
        })
        .catch(error => {
          if (error instanceof errors.URLChangedError) {
            return;
          }

          if (this.errorComponent) {
            this.views.splice(1);
            this.views[0].name = null;
            this.views[0].routerView.dispatch({
              route: {component: this.errorComponent},
              props: {error},
            });
          }

          this.broadcastErrorEvent(error);
        });
    }
  }

  /**
   * Reload root router view.
   * @returns {undefined}
   */
  reload() {
    const route = this.getCurrentRoute();
    const params = utils.parseRouteParams(this.history.location, route);
    this.promise = this.broadcastStartEvent({
      action: historyActions.RELOAD,
      previousRoute: route,
      previousParams: params,
      nextRoute: route,
      nextParams: params,
    })
      .then(() => utils.fetchResolveData(route, params, {}, this.history))
      .then(resolveData => {
        const props = {
          ...utils.flattenResolveData(resolveData),
          key: Math.random().toString(36),
          params,
        };
        const routeChain = [...route.parents, route];
        this.currentResolveData = resolveData;
        this.views.splice(1);
        this.views.forEach((view, index) => {
          view.routerView.dispatch({route: routeChain[index], props});
        });
        return [historyActions.RELOAD, route, params, route, params, props];
      })
      .catch(error => {
        if (error instanceof errors.URLChangedError) {
          return;
        }

        if (this.errorComponent) {
          this.views.splice(1);
          this.views[0].name = null;
          this.views[0].routerView.dispatch({
            route: {component: this.errorComponent},
            props: {error},
          });
        }

        this.broadcastErrorEvent(error);
      });
  }

  /**
   * Push/Replace a state to the history.
   * If the new URI and the old one are same, it will reload the current page.
   * @param {string|{name: string, params: {Object}}} target
   *  1. {string}:
   *    The target is the URI.
   *  2. {name: string: params: {Object}}
   * @param {{replace: boolean, reload: boolean}} options - Router direct options.
   * @returns {undefined}
   */
  go(target, options = {}) {
    let historyDestination;
    let historyState;
    let currentUri;

    this.isReloadNextHistoryChange = Boolean(options.reload);
    if (this.currentRoute) {
      currentUri = this.currentRoute.generateUri(this.currentParams);
    } else {
      currentUri = `${this.history.location.pathname}${this.history.location.search}`;
    }

    if (typeof target === 'string') {
      if (currentUri === target) {
        this.reload();
        return;
      }

      const url = new URL(target, location.origin);

      historyDestination = {
        pathname: url.pathname,
        search: url.search || '',
      };
    } else {
      const route = utils.findRouteByNameInRoutes(target.name, this.routes);
      const {pathname, search} = route.generateLocation(target.params || {});
      const uri = `${pathname}${search || ''}`;

      if (currentUri === uri) {
        this.reload();
        return;
      }

      historyDestination = {pathname, search: search || ''};
      historyState = {name: target.name, params: target.params || {}};
    }

    if (options.replace) {
      this.history.replace(historyDestination, historyState);
    } else {
      this.history.push(historyDestination, historyState);
    }
  }

  /**
   * Render the error component.
   * @param {Error} error - The error information.
   * @returns {undefined}
   */
  renderError(error) {
    if (!this.errorComponent) {
      return;
    }

    this.views.splice(1);
    this.views[0].name = null;
    this.views[0].routerView.dispatch({
      route: {component: this.errorComponent},
      props: {error},
    });
  }

  /**
   * @param {Object} options - The event options.
   * @param {string} options.action - "PUSH|REPLACE|POP|RELOAD|INITIAL"
   * @param {Route|null} options.previousRoute - The previous route.
   * @param {Object|null} options.previousParams - Previous params.
   * @param {Route} options.nextRoute - The next route.
   * @param {Object} options.nextParams - Next params.
   * @returns {Promise<*>} - After all handler call next().
   */
  broadcastStartEvent({action, previousRoute, previousParams, nextRoute, nextParams}) {
    return new Promise(resolve => {
      let nextCounts = 0;
      let fromState = null;
      const totalStartHandler = this.eventHandlers.changeStart.length;
      const toState = {
        name: nextRoute.name,
        params: nextParams,
      };

      if (action !== historyActions.INITIAL) {
        fromState = {
          name: previousRoute.name,
          params: previousParams,
        };
      }

      if (totalStartHandler > 0) {
        this.eventHandlers.changeStart.forEach(handler => {
          handler.func(action, toState, fromState, () => {
            nextCounts += 1;
            if (nextCounts === totalStartHandler) {
              resolve();
            }
          });
        });
      } else {
        resolve();
      }
    });
  }

  /**
   * @param {Object} options - The event options.
   * @param {string} options.action - "PUSH|REPLACE|POP|RELOAD|INITIAL"
   * @param {Route|null} options.previousRoute - The previous route.
   * @param {Object|null} options.previousParams - Previous params.
   * @param {Route} options.nextRoute - The next route.
   * @param {Object} options.nextParams - Next params.
   * @returns {undefined}
   */
  broadcastSuccessEvent({action, previousRoute, previousParams, nextRoute, nextParams}) {
    let fromState = null;
    const toState = {
      name: nextRoute.name,
      params: nextParams,
    };

    if (action !== historyActions.INITIAL) {
      fromState = {
        name: previousRoute.name,
        params: previousParams,
      };
    }

    this.eventHandlers.changeSuccess.forEach(handler => {
      handler.func(action, toState, fromState);
    });
  }

  /**
   * @param {Error} error - The error information.
   * @returns {undefined}
   */
  broadcastErrorEvent(error) {
    this.eventHandlers.changeError.forEach(handler => {
      handler.func(error);
    });
  }

  /**
   * Listen the change event.
   * @param {string} event - "ChangeStart|ChangeSuccess|ChangeError"
   * @param {
   *    ((action: string, toState: ({name: string, params: Object}|null), fromState: {name: string, params: Object}, next: Function) => void)|
   *    ((action: string, toState: ({name: string, params: Object}|null), fromState: {name: string, params: Object}) => void)|
   *    ((error: Error) => void)
   *  } func - The handler.
   * @returns {() => void} - The unsubscribe function.
   */
  listen(event, func) {
    const table = {
      ChangeStart: this.eventHandlers.changeStart,
      ChangeSuccess: this.eventHandlers.changeSuccess,
      ChangeError: this.eventHandlers.changeError,
    };
    const handlers = table[event];
    const id = Math.random().toString(36);

    if (handlers == null) {
      throw new Error('event type error');
    }

    handlers.push({id, func});
    return () => {
      const handlerIndex = handlers.findIndex(x => x.id === id);
      if (handlerIndex >= 0) {
        handlers.splice(handlerIndex, 1);
      }
    };
  }

  /**
   * Get the current route via @history and @routes.
   * @returns {Route} - The route.
   */
  getCurrentRoute() {
    return this.findRoute(this.history.location);
  }

  /**
   * @param {string} name - The route name.
   * @returns {Route} - The route.
   */
  findRouteByName(name) {
    return utils.findRouteByNameInRoutes(name, this.routes);
  }

  /**
   * Find the route at this.routes by the location.
   * @param {history.location} location - The history location.
   * @returns {Route} - The route.
   */
  findRoute(location) {
    for (let index = 0; index < this.routes.length; index += 1) {
      const route = this.routes[index];

      if (route.matchReg.test(location.pathname)) {
        if (route.isAbstract) {
          continue;
        }

        return route;
      }
    }

    throw new Error('Please define the not found page {uri: ".*"}.');
  }
};
