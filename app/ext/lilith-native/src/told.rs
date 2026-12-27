//! 别的线程说的一件事，界面上跟着变。

use std::{
    future::poll_fn,
    sync::{Mutex, MutexGuard, PoisonError},
    task::{Poll, Waker},
};

use nsh_core::prelude::*;

/// 见本模块说明。
pub struct Told<T>(Mutex<Inner<T>>);

struct Inner<T> {
    now: T,
    waiting: Vec<Waker>,
}

impl<T: Clone + PartialEq> Told<T> {
    pub const fn new(now: T) -> Self {
        Self(Mutex::new(Inner {
            now,
            waiting: Vec::new(),
        }))
    }

    fn inner(&self) -> MutexGuard<'_, Inner<T>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn now(&self) -> T {
        self.inner().now.clone()
    }

    /// 现在是这样；和原来一样就什么也不做。
    pub fn tell(&self, now: T) {
        let mut inner = self.inner();
        if inner.now == now {
            return;
        }
        inner.now = now;
        let waiting = std::mem::take(&mut inner.waiting);
        drop(inner);
        waiting.into_iter().for_each(Waker::wake);
    }

    /// 不再是 `seen` 时的样子；还是的话，等它变。
    pub async fn changed(&self, seen: &T) -> T {
        poll_fn(|cx| {
            let mut inner = self.inner();
            if inner.now != *seen {
                return Poll::Ready(inner.now.clone());
            }
            if !(inner.waiting.iter()).any(|one| one.will_wake(cx.waker())) {
                inner.waiting.push(cx.waker().clone());
            }
            Poll::Pending
        })
        .await
    }
}

impl<T: Clone + PartialEq + 'static> Told<T> {
    /// 一直跟着它变的信号。
    pub fn follow(&'static self) -> Signal<T> {
        let shown = signal(self.now());
        spawn(async move {
            loop {
                shown.set(self.changed(&shown.get_untracked()).await);
            }
        });
        shown
    }
}
