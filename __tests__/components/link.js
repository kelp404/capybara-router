const history = require('history');
const React = require('react');
const {render, fireEvent} = require('@testing-library/react');
const Route = require('../../lib/route');
const utils = require('../../lib/utils');
const {Router, Link} = require('../../');

// The jsdom does not implement navigation, so stop the anchor's default action for
// the clicks that Link lets through (meta key, ctrl key).
const preventNavigation = event => event.preventDefault();

let router;
beforeEach(() => {
  document.addEventListener('click', preventNavigation);
  router = new Router({
    history: history.createMemoryHistory({initialEntries: ['/']}),
    routes: [
      {name: 'home', uri: '/'},
    ],
  });
});
afterEach(() => {
  document.removeEventListener('click', preventNavigation);
  jest.restoreAllMocks();
});

test('Link component render.', () => {
  const {asFragment} = render(<Link to='https://github.com'>GitHub</Link>);
  expect(asFragment()).toMatchSnapshot();
});

test('Link component render with object props.', () => {
  const route = new Route({
    name: 'web',
    uri: '/web?index',
  });
  jest.spyOn(utils, 'findRouteByNameInRoutes').mockImplementation(name => {
    expect(name).toBe('web');
    return route;
  });
  jest.spyOn(route, 'generateUri').mockImplementation(() => '/web?index=0');
  const {asFragment} = render(<Link to={{name: 'web', params: {index: 0}}}>Web</Link>);
  expect(utils.findRouteByNameInRoutes).toHaveBeenCalled();
  expect(route.generateUri).toHaveBeenCalledWith({index: 0});
  expect(asFragment()).toMatchSnapshot();
});

test('Link component calls router.go() when it was clicked.', () => {
  router.go = jest.fn(() => {});
  const {getByText} = render(<Link to='https://github.com'>GitHub</Link>);
  fireEvent.click(getByText('GitHub'));
  expect(router.go).toHaveBeenCalledWith('https://github.com');
});

test('Link component does not call router.go() when it was clicked with the meta key.', () => {
  router.go = jest.fn(() => {});
  const {getByText} = render(<Link to='https://github.com'>GitHub</Link>);
  fireEvent.click(getByText('GitHub'), {metaKey: true});
  expect(router.go).not.toHaveBeenCalled();
});

test('Link component does not call router.go() when it was clicked with the ctrl key.', () => {
  router.go = jest.fn(() => {});
  const {getByText} = render(<Link to='https://github.com'>GitHub</Link>);
  fireEvent.click(getByText('GitHub'), {ctrlKey: true});
  expect(router.go).not.toHaveBeenCalled();
});
