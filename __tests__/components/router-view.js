const history = require('history');
const React = require('react');
const {render, act} = require('@testing-library/react');
const {Router, RouterView} = require('../../');

let router;
beforeEach(() => {
  router = new Router({
    history: history.createMemoryHistory({initialEntries: ['/']}),
    routes: [
      {name: 'home', uri: '/', component: () => <div>Home</div>},
    ],
  });
  router.start();
});

test('RouterView component render.', async () => {
  const {asFragment} = render(<RouterView>Loading</RouterView>);
  expect(asFragment()).toMatchSnapshot();
  // Let the router dispatch the home route before the view is unmounted.
  await act(() => router.promise);
});

test('RouterView component render with a child component.', () => {
  class Child extends React.Component {
    render() {
      // eslint-disable-next-line react/prop-types
      return <div className={this.props.className}>child</div>;
    }
  }

  let routerView;
  router.registerRouterView = jest.fn(view => {
    routerView = view;
  });
  const {asFragment} = render(<RouterView>Loading</RouterView>);
  act(() => {
    routerView.dispatch({
      route: {component: Child},
      props: {className: 'head'},
    });
  });
  expect(asFragment()).toMatchSnapshot();
});

test('RouterView component will call router.registerRouterView() on the mount event.', () => {
  router.registerRouterView = jest.fn(() => {});
  render(<RouterView>Loading</RouterView>);
  expect(router.registerRouterView).toHaveBeenCalled();
});
