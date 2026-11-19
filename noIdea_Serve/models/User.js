// models/User.js
const { DataTypes } = require('sequelize');
const sequelize = require('../config/db'); // 引入 Sequelize 连接实例
const User = sequelize.define('User', {
  role: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'user' },
  feature_permissions: { type: DataTypes.JSON, allowNull: true, defaultValue: null },
  username: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  password: {
    type: DataTypes.STRING,
    allowNull: false
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
  }
}, {
  tableName: 'users',
  // timestamps: true,  // 自动生成 createdAt 和 updatedAt 字段
  createdAt: 'created_at',  // 映射到数据库中的 created_at 字段
  updatedAt: false
});

module.exports = User;
