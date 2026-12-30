-- 仅用于在新电脑上创建演示数据库。已有 user_crud_test 数据库时不要执行。
-- 这是根据项目所需字段和示例数据编写的演示脚本，不是原数据库的导出文件。
-- 执行前，把下面两处「请替换为自己的数据库密码」换成自己设置的同一个密码。

SET NAMES utf8mb4;

CREATE DATABASE user_crud_test DEFAULT CHARACTER SET utf8mb4;
USE user_crud_test;

CREATE TABLE department (
  id INT PRIMARY KEY,
  name VARCHAR(50) NOT NULL
);

CREATE TABLE `user` (
  id INT PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  age INT,
  dept_id INT,
  FOREIGN KEY (dept_id) REFERENCES department(id)
);

INSERT INTO department (id, name) VALUES
  (1, '研发部'),
  (2, '测试部'),
  (3, '研发部'),
  (4, '测试部');

INSERT INTO `user` (id, name, age, dept_id) VALUES
  (1, '张三', 20, 1),
  (2, '李四', 21, 1),
  (3, '赵六', 25, 1);

CREATE USER 'askdata_ro'@'localhost' IDENTIFIED BY '请替换为自己的数据库密码';
CREATE USER 'askdata_ro'@'127.0.0.1' IDENTIFIED BY '请替换为自己的数据库密码';
GRANT SELECT ON user_crud_test.* TO 'askdata_ro'@'localhost';
GRANT SELECT ON user_crud_test.* TO 'askdata_ro'@'127.0.0.1';
